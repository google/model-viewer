
const USDZ_UV_ATTRIBUTES = ['uv', 'uv1', 'uv2', 'uv3'] as const;

const USDZ_TEXTURE_KEYS = [
  'map',
  'alphaMap',
  'aoMap',
  'emissiveMap',
  'metalnessMap',
  'normalMap',
  'roughnessMap',
] as const;

export function findUnusedUVSets(root: Object3D): string[] {
  const unused = new Set<string>();

  root.traverse((obj) => {
    const mesh = obj as {
      isMesh?: boolean;
      geometry?: {attributes?: Record<string, unknown>};
      material?: Record<string, unknown>|Array<Record<string, unknown>>;
    };
    if (!mesh.isMesh || !mesh.geometry?.attributes || !mesh.material) {
      return;
    }

    const attributes = mesh.geometry.attributes;
    const presentUVs = USDZ_UV_ATTRIBUTES.filter(
        (attr) => attributes[attr] !== undefined);
    if (presentUVs.length === 0) {
      return;
    }

    const materials =
        Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const usedUVs = new Set<string>();

    for (const mat of materials) {
      if (!mat) {
        continue;
      }
      for (const key of USDZ_TEXTURE_KEYS) {
        const tex = mat[key] as {channel?: number}|undefined;
        if (!tex) {
          continue;
        }
        const channel = tex.channel ?? 0;
        const attrName = channel === 0 ? 'uv' : `uv${channel}`;
        usedUVs.add(attrName);
        if (key === 'aoMap' && channel === 0 && attributes.uv2 !== undefined) {
          usedUVs.add('uv2');
        }
      }
    }

    for (const uvAttr of presentUVs) {
      if (!usedUVs.has(uvAttr)) {
        unused.add(uvAttr);
      }
    }
  });

  return Array.from(unused);
}

/* @license
 * Copyright 2019 Google LLC. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the 'License');
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an 'AS IS' BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {property} from 'lit/decorators.js';
import {ColorManagement, LinearTransfer, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, NoColorSpace, Object3D, Texture, WebGLRenderer} from 'three';
import {USDZExporter} from 'three/examples/jsm/exporters/USDZExporter.js';
import {decompress} from 'three/examples/jsm/utils/WebGLTextureUtils.js';

import {IS_AR_QUICKLOOK_CANDIDATE, IS_IOS_GSA, IS_SCENEVIEWER_CANDIDATE, IS_WEBXR_AR_CANDIDATE} from '../constants.js';
import ModelViewerElementBase, {$needsRender, $progressTracker, $renderer, $scene, $shouldAttemptPreload, $updateSource} from '../model-viewer-base.js';
import {enumerationDeserializer} from '../styles/deserializers.js';
import {ARStatus, ARTracking} from '../three-components/ARRenderer.js';
import {Constructor, waitForEvent} from '../utilities.js';

let isWebXRBlocked = false;
let isSceneViewerBlocked = false;
const noArViewerSigil = '#model-viewer-no-ar-fallback';

// User-Agent Client Hints are not in TypeScript's DOM lib yet.
interface NavigatorUAData {
  getHighEntropyValues?
      (hints: string[]): Promise<{formFactor?: string | string[]}>;
}

/** Whether the browser reports an XR headset form factor via UA-CH. */
const isXRFormFactor = async(): Promise<boolean> => {
  const {userAgentData} =
      navigator as Navigator & {userAgentData?: NavigatorUAData};
  if (userAgentData?.getHighEntropyValues == null) {
    return false;
  }
  const {formFactor} = await userAgentData.getHighEntropyValues(['formFactor']);
  return formFactor?.includes('XR') ?? false;
};

export type ARMode = 'quick-look'|'scene-viewer'|'webxr'|'none';

const deserializeARModes = enumerationDeserializer<ARMode>(
    ['quick-look', 'scene-viewer', 'webxr', 'none']);

const DEFAULT_AR_MODES = 'webxr scene-viewer quick-look';

const ARMode: {[index: string]: ARMode} = {
  QUICK_LOOK: 'quick-look',
  SCENE_VIEWER: 'scene-viewer',
  WEBXR: 'webxr',
  NONE: 'none'
};

export interface ARStatusDetails {
  status: ARStatus;
}

export interface ARTrackingDetails {
  status: ARTracking;
}

const $arButtonContainer = Symbol('arButtonContainer');
const $enterARWithWebXR = Symbol('enterARWithWebXR');
export const $openSceneViewer = Symbol('openSceneViewer');
export const $openIOSARQuickLook = Symbol('openIOSARQuickLook');
const $canActivateAR = Symbol('canActivateAR');
const $arMode = Symbol('arMode');
const $arModes = Symbol('arModes');
const $arAnchor = Symbol('arAnchor');
const $preload = Symbol('preload');

const $onARButtonContainerClick = Symbol('onARButtonContainerClick');
const $onARStatus = Symbol('onARStatus');
const $onARTracking = Symbol('onARTracking');
const $onARTap = Symbol('onARTap');
const $selectARMode = Symbol('selectARMode');
const $triggerLoad = Symbol('triggerLoad');

const USDZ_TEXTURE_SLOTS = [
  'map',
  'emissiveMap',
  'normalMap',
  'aoMap',
  'roughnessMap',
  'metalnessMap',
  'alphaMap',
  'clearcoatMap',
  'clearcoatRoughnessMap',
] as const;

/**
 * three's USDZExporter writes `sourceColorSpace = "raw"` only for
 * `NoColorSpace`, tagging `LinearSRGBColorSpace` (which KTX2Loader assigns to
 * linear data textures with BT.709 primaries) as `"sRGB"`. Temporarily
 * normalize linear-transfer textures to `NoColorSpace` for export and return
 * the original values to restore afterward.
 */
function normalizeLinearTextureColorSpaces(root: Object3D):
    Map<Texture, string> {
  const saved = new Map<Texture, string>();
  root.traverse((object) => {
    const material = (object as Mesh).material;
    if (material == null ||
        !(material as MeshStandardMaterial).isMeshStandardMaterial) {
      return;
    }
    const standardMaterial = material as MeshPhysicalMaterial;
    for (const slot of USDZ_TEXTURE_SLOTS) {
      const texture = standardMaterial[slot];
      if (texture != null && !saved.has(texture) &&
          texture.colorSpace !== NoColorSpace &&
          ColorManagement.spaces[texture.colorSpace]?.transfer ===
              LinearTransfer) {
        saved.set(texture, texture.colorSpace);
        texture.colorSpace = NoColorSpace;
      }
    }
  });
  return saved;
}

export declare interface ARInterface {
  ar: boolean;
  arModes: string;
  arScale: string;
  arPlacement: string;
  iosSrc: string|null;
  xrEnvironment: boolean;
  arUsdzMaxTextureSize: string;
  readonly canActivateAR: boolean;
  activateAR(): Promise<void>;
}

export const ARMixin = <T extends Constructor<ModelViewerElementBase>>(
    ModelViewerElement: T): Constructor<ARInterface>&T => {
  class ARModelViewerElement extends ModelViewerElement {
    @property({type: Boolean, attribute: 'ar'}) ar: boolean = false;

    @property({type: String, attribute: 'ar-scale'}) arScale: string = 'auto';

    @property({type: String, attribute: 'ar-usdz-max-texture-size'})
    arUsdzMaxTextureSize: string = 'auto';

    @property({type: String, attribute: 'ar-placement'})
    arPlacement: string = 'floor';

    @property({type: String, attribute: 'ar-modes'})
    arModes: string = DEFAULT_AR_MODES;

    @property({type: String, attribute: 'ios-src'}) iosSrc: string|null = null;

    @property({type: Boolean, attribute: 'xr-environment'})
    xrEnvironment: boolean = false;

    get canActivateAR(): boolean {
      return this[$arMode] !== ARMode.NONE;
    }

    protected[$canActivateAR]: boolean = false;

    // TODO: Add this to the shadow root as part of this mixin's
    // implementation:
    protected[$arButtonContainer]: HTMLElement =
        this.shadowRoot!.querySelector('.ar-button') as HTMLElement;

    protected[$arAnchor] = document.createElement('a');

    protected[$arModes]: Set<ARMode> = new Set();
    protected[$arMode]: ARMode = ARMode.NONE;
    protected[$preload] = false;

    private[$onARButtonContainerClick] = (event: Event) => {
      event.preventDefault();
      this.activateAR();
    };

    private[$onARStatus] = ({status}: {status: ARStatus}) => {
      if (status === ARStatus.NOT_PRESENTING ||
          this[$renderer].arRenderer.presentedScene === this[$scene]) {
        this.setAttribute('ar-status', status);
        this.dispatchEvent(
            new CustomEvent<ARStatusDetails>('ar-status', {detail: {status}}));
        if (status === ARStatus.NOT_PRESENTING) {
          this.removeAttribute('ar-tracking');
        } else if (status === ARStatus.SESSION_STARTED) {
          this.setAttribute('ar-tracking', ARTracking.TRACKING);
        }
      }
    };

    private[$onARTracking] = ({status}: {status: ARTracking}) => {
      this.setAttribute('ar-tracking', status);
      this.dispatchEvent(new CustomEvent<ARTrackingDetails>(
          'ar-tracking', {detail: {status}}));
    };

    private[$onARTap] = (event: Event) => {
      if ((event as any).data === '_apple_ar_quicklook_button_tapped') {
        this.dispatchEvent(new CustomEvent('quick-look-button-tapped'));
      }
    };

    connectedCallback() {
      super.connectedCallback();

      if (this[$renderer].arRenderer != null) {
        this[$renderer].arRenderer.addEventListener(
            'status', this[$onARStatus]);
        this.setAttribute('ar-status', ARStatus.NOT_PRESENTING);

        this[$renderer].arRenderer.addEventListener(
            'tracking', this[$onARTracking]);
      }

      this[$arAnchor].addEventListener('message', this[$onARTap]);
    }

    disconnectedCallback() {
      super.disconnectedCallback();

      if (this[$renderer].arRenderer != null) {
        this[$renderer].arRenderer.removeEventListener(
            'status', this[$onARStatus]);
        this[$renderer].arRenderer.removeEventListener(
            'tracking', this[$onARTracking]);
      }

      this[$arAnchor].removeEventListener('message', this[$onARTap]);
    }

    update(changedProperties: Map<string|number|symbol, unknown>) {
      super.update(changedProperties);

      if (changedProperties.has('arScale')) {
        this[$scene].canScale = this.arScale !== 'fixed';
      }

      if (changedProperties.has('arPlacement')) {
        this[$scene].updateShadow();
        this[$needsRender]();
      }

      if (changedProperties.has('arModes')) {
        this[$arModes] = deserializeARModes(this.arModes);
      }

      if (changedProperties.has('ar') || changedProperties.has('arModes') ||
          changedProperties.has('src') || changedProperties.has('iosSrc') ||
          changedProperties.has('arUsdzMaxTextureSize')) {
        this[$selectARMode]();
      }
    }

    /**
     * Activates AR. Note that for any mode that is not WebXR-based, this
     * method most likely has to be called synchronous from a user
     * interaction handler. Otherwise, attempts to activate modes that
     * require user interaction will most likely be ignored.
     */
    async activateAR() {
      switch (this[$arMode]) {
        case ARMode.QUICK_LOOK:
          await this[$openIOSARQuickLook]();
          break;
        case ARMode.WEBXR:
          await this[$enterARWithWebXR]();
          break;
        case ARMode.SCENE_VIEWER:
          await this[$openSceneViewer]();
          break;
        default:
          console.warn(
              'No AR Mode can be activated. This is probably due to missing \
configuration or device capabilities');
          break;
      }
    }

    async[$selectARMode]() {
      let arMode = ARMode.NONE;
      if (this.ar) {
        if (this.src != null) {
          for (const value of this[$arModes]) {
            if (value === 'webxr' && IS_WEBXR_AR_CANDIDATE && !isWebXRBlocked &&
                await this[$renderer].arRenderer.supportsPresentation()) {
              arMode = ARMode.WEBXR;
              break;
            }
            if (value === 'scene-viewer' && !isSceneViewerBlocked &&
                (IS_SCENEVIEWER_CANDIDATE || await isXRFormFactor())) {
              arMode = ARMode.SCENE_VIEWER;
              break;
            }
            if (value === 'quick-look' && IS_AR_QUICKLOOK_CANDIDATE &&
                !IS_IOS_GSA) {
              arMode = ARMode.QUICK_LOOK;
              break;
            }
          }
        }

        // The presence of ios-src overrides the absence of quick-look
        // ar-mode.
        if (arMode === ARMode.NONE && this.iosSrc != null &&
            IS_AR_QUICKLOOK_CANDIDATE && !IS_IOS_GSA) {
          arMode = ARMode.QUICK_LOOK;
        }
      }

      if (arMode !== ARMode.NONE) {
        this[$arButtonContainer].classList.add('enabled');
        this[$arButtonContainer].addEventListener(
            'click', this[$onARButtonContainerClick]);
      } else if (this[$arButtonContainer].classList.contains('enabled')) {
        this[$arButtonContainer].removeEventListener(
            'click', this[$onARButtonContainerClick]);
        this[$arButtonContainer].classList.remove('enabled');

        // If AR went from working to not, notify the element.
        const status = ARStatus.FAILED;
        this.setAttribute('ar-status', status);
        this.dispatchEvent(
            new CustomEvent<ARStatusDetails>('ar-status', {detail: {status}}));
      }
      this[$arMode] = arMode;
    }

    protected async[$enterARWithWebXR]() {
      await this[$triggerLoad]();

      try {
        this[$arButtonContainer].removeEventListener(
            'click', this[$onARButtonContainerClick]);
        const {arRenderer} = this[$renderer];
        arRenderer.placeOnWall = this.arPlacement === 'wall';
        await arRenderer.present(this[$scene], this.xrEnvironment);
      } catch (error) {
        console.warn('Error while trying to present in AR with WebXR');
        console.error(error);
        await this[$renderer].arRenderer.stopPresenting();
        isWebXRBlocked = true;
        console.warn('Falling back to next ar-mode');
        await this[$selectARMode]();
        this.activateAR();
      } finally {
        this[$selectARMode]();
      }
    }

    async[$triggerLoad]() {
      if (!this.loaded) {
        this[$preload] = true;
        this[$updateSource]();
        await waitForEvent(this, 'load');
        this[$preload] = false;
      }
    }

    [$shouldAttemptPreload](): boolean {
      return super[$shouldAttemptPreload]() || this[$preload];
    }

    /**
     * Takes a URL and a title string, and attempts to launch Scene Viewer on
     * the current device.
     */
    async[$openSceneViewer]() {
      const location = self.location.toString();
      const locationUrl = new URL(location);
      const extraModels = Array.from(this.querySelectorAll('extra-model')) as
          Array<import('./extra-model.js').ExtraModelElement>;
      const extraUrlsList =
          extraModels.map(m => m.src).filter(src => src != null) as
          Array<string>;
      const firstSrc = this.src || extraUrlsList[0] || null;
      if (!firstSrc) {
        console.warn(
            'No src or extra-model provided for Scene Viewer fallback.');
        return;
      }
      const modelUrl = new URL(firstSrc, location);

      // Note: While it would be ideal to export and pass a composited GLB for
      // multi-model scenes, Android's Scene Viewer app cannot securely read
      // browser-generated `blob:` URIs due to cross-process security
      // restrictions. Attempting to pass one will cause Scene Viewer to crash
      // or fail silently. To prevent this, we intentionally skip exporting the
      // scene and gracefully degrade to serving only the base model's remote
      // URI.

      if (modelUrl.hash) {
        modelUrl.hash = '';
      }
      const params = new URLSearchParams(modelUrl.search);

      locationUrl.hash = noArViewerSigil;

      // modelUrl can contain title/link/sound etc.
      params.set('mode', 'ar_preferred');
      if (!params.has('disable_occlusion')) {
        params.set('disable_occlusion', 'true');
      }
      if (this.arScale === 'fixed') {
        params.set('resizable', 'false');
      }
      if (this.arPlacement === 'wall') {
        params.set('enable_vertical_placement', 'true');
      }
      if (params.has('sound')) {
        const soundUrl = new URL(params.get('sound')!, location);
        params.set('sound', soundUrl.toString());
      }
      if (params.has('link')) {
        const linkUrl = new URL(params.get('link')!, location);
        params.set('link', linkUrl.toString());
      }

      const intent = `intent://arvr.google.com/scene-viewer/1.2?${
          params.toString() + '&file=' +
          encodeURIComponent(
              modelUrl
                  .toString())}#Intent;scheme=https;package=com.google.android.googlequicksearchbox;action=android.intent.action.VIEW;S.browser_fallback_url=${
          encodeURIComponent(locationUrl.toString())};end;`;

      const undoHashChange = () => {
        if (self.location.hash === noArViewerSigil) {
          isSceneViewerBlocked = true;
          // The new history will be the current URL with a new hash.
          // Go back one step so that we reset to the expected URL.
          // NOTE(cdata): this should not invoke any browser-level navigation
          // because hash-only changes modify the URL in-place without
          // navigating:
          self.history.back();
          console.warn('Error while trying to present in AR with Scene Viewer');
          console.warn('Falling back to next ar-mode');
          this[$selectARMode]();
          // Would be nice to activateAR() here, but webXR fails due to not
          // seeing a user activation.
        }
      };

      self.addEventListener('hashchange', undoHashChange, {once: true});

      this[$arAnchor].setAttribute('href', intent);
      this[$arAnchor].click();
    }

    /**
     * Takes a URL to a USDZ file and sets the appropriate fields so that
     * Safari iOS can intent to their AR Quick Look.
     */
    async[$openIOSARQuickLook]() {
      const generateUsdz = !this.iosSrc;

      this[$arButtonContainer].classList.remove('enabled');

      let objectURL: string;
      try {
        objectURL = generateUsdz ? await this.prepareUSDZ() : this.iosSrc!;
      } catch (error) {
        this[$arButtonContainer].classList.add('enabled');
        throw error;
      }
      const modelUrl = new URL(objectURL, self.location.toString());

      if (generateUsdz) {
        const location = self.location.toString();
        const locationUrl = new URL(location);
        const extraModels = Array.from(this.querySelectorAll('extra-model')) as
            Array<import('./extra-model.js').ExtraModelElement>;
        const extraUrlsList =
            extraModels.map(m => m.src).filter(src => src != null) as
            Array<string>;
        const firstSrc = this.src || extraUrlsList[0] || null;
        if (firstSrc) {
          const srcUrl = new URL(firstSrc, locationUrl);
          if (srcUrl.hash) {
            modelUrl.hash = srcUrl.hash;
          }
        }
      }

      if (this.arScale === 'fixed') {
        if (modelUrl.hash) {
          modelUrl.hash += '&';
        }
        modelUrl.hash += 'allowsContentScaling=0';
      }

      const anchor = this[$arAnchor];
      anchor.setAttribute('rel', 'ar');
      const img = document.createElement('img');
      anchor.appendChild(img);
      anchor.setAttribute('href', modelUrl.toString());
      if (generateUsdz) {
        anchor.setAttribute('download', 'model.usdz');
      }

      // attach anchor to shadow DOM to ensure iOS16 ARQL banner click message
      // event propagation
      anchor.style.display = 'none';
      if (!anchor.isConnected) {
        this.shadowRoot!.appendChild(anchor);
      }

      anchor.click();
      anchor.removeChild(img);
      if (generateUsdz) {
        URL.revokeObjectURL(objectURL);
      }
      this[$arButtonContainer].classList.add('enabled');
    }

    async prepareUSDZ(): Promise<string> {
      const updateSourceProgress =
          this[$progressTracker].beginActivity('usdz-conversion');

      await this[$triggerLoad]();

      const {models, shadow, target} = this[$scene];
      if (models.length === 0 || models[0] == null) {
        return '';
      }

      let visible = false;

      // Remove shadow from export
      if (shadow != null) {
        visible = shadow.visible;
        shadow.visible = false;
      }

      updateSourceProgress(0.2);

      const usdzOptions = this.arPlacement === 'wall' ?
          {includeAnchoringProperties: false} :
          {};

      const parsedMaxTextureSize = parseInt(this.arUsdzMaxTextureSize, 10);
      const maxTextureSize = isNaN(Number(this.arUsdzMaxTextureSize)) ||
              isNaN(parsedMaxTextureSize) ?
          Infinity :
          Math.max(parsedMaxTextureSize, 16);

      const unusedUVSets = findUnusedUVSets(target);
      if (unusedUVSets.length > 0) {
        console.warn(
            `Model contains unused UV set(s) (${unusedUVSets.join(', ')}). ` +
            'USDZExporter writes all UV sets into the .usda file, which can ' +
            'inflate file size or cause iOS AR Quick Look failures.');
      }

      const exporter = new USDZExporter();
      // Compressed (e.g. KTX2) textures must be decompressed before they can be
      // written as PNG. Share one WebGL context for all textures and decompress
      // at the capped size to limit memory use on mobile devices.
      let decompressRenderer: WebGLRenderer|undefined;
      exporter.textureUtils = {
        decompress: (texture: Texture) => {
          if (decompressRenderer == null) {
            // WebGLTextureUtils outputs straight (unpremultiplied) RGBA; using
            // premultipliedAlpha: false prevents drawImage() from dividing RGB
            // by alpha and blowing out semi-transparent textures.
            decompressRenderer = new WebGLRenderer({
              antialias: false,
              alpha: true,
              premultipliedAlpha: false,
            });
          }
          const decompressed =
              decompress(texture, maxTextureSize, decompressRenderer);
          // three's WebGLTextureUtils clamps width and height independently
          // instead of scaling proportionally; resize non-square textures to
          // preserve their aspect ratio like USDZExporter's imageToCanvas().
          const sourceImage =
              texture.image as {width?: number, height?: number}|undefined;
          const srcWidth = sourceImage?.width ?? 0;
          const srcHeight = sourceImage?.height ?? 0;
          if (srcWidth > 0 && srcHeight > 0 &&
              Math.max(srcWidth, srcHeight) > maxTextureSize) {
            const scale = maxTextureSize / Math.max(srcWidth, srcHeight);
            const targetWidth = Math.max(1, Math.floor(srcWidth * scale));
            const targetHeight = Math.max(1, Math.floor(srcHeight * scale));
            const image = decompressed.image as HTMLCanvasElement;
            if (image.width !== targetWidth || image.height !== targetHeight) {
              const resized = document.createElement('canvas');
              resized.width = targetWidth;
              resized.height = targetHeight;
              resized.getContext('2d')!.drawImage(
                  image, 0, 0, targetWidth, targetHeight);
              decompressed.image = resized;
            }
          }
          return decompressed;
        }
      };

      const exportGroup = new Object3D();
      exportGroup.position.copy(target.position);

      for (const m of models) {
        target.remove(m);
        exportGroup.add(m);
      }
      exportGroup.updateWorldMatrix(false, true);

      const savedColorSpaces = normalizeLinearTextureColorSpaces(exportGroup);

      let arraybuffer: ArrayBuffer;
      try {
        arraybuffer = await exporter.parseAsync(exportGroup, {
          ...usdzOptions,
          maxTextureSize,
        });
      } finally {
        for (const [texture, colorSpace] of savedColorSpaces) {
          texture.colorSpace = colorSpace;
        }
        for (const m of models) {
          exportGroup.remove(m);
          target.add(m);
        }
        if (shadow != null) {
          shadow.visible = visible;
        }
        decompressRenderer?.forceContextLoss();
        decompressRenderer?.dispose();
        updateSourceProgress(1);
      }

      const blob = new Blob([arraybuffer], {
        type: 'model/vnd.usdz+zip',
      });

      const url = URL.createObjectURL(blob);

      return url;
    }
  }

  return ARModelViewerElement;
};
