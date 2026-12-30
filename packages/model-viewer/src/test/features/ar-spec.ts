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

import '../renderer-gate.js';

import {expect} from 'chai';
import {Mesh, MeshStandardMaterial, Texture} from 'three';
import {strFromU8, unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

import {IS_ANDROID, IS_IOS} from '../../constants.js';
import {$openIOSARQuickLook, $openSceneViewer, $selectARMode} from '../../features/ar.js';
import {$progressTracker, $renderer, $scene} from '../../model-viewer-base.js';
import {ModelViewerElement} from '../../model-viewer.js';
import {waitForEvent} from '../../utilities.js';
import {assetPath, rafPasses, spy} from '../helpers.js';

suite('AR', () => {
  let element: ModelViewerElement;
  let intentUrls: Array<string>;
  let restoreAnchorClick: () => void;

  setup(() => {
    element = new ModelViewerElement();
    document.body.insertBefore(element, document.body.firstChild);
    intentUrls = [];
    restoreAnchorClick = spy(HTMLAnchorElement.prototype, 'click', {
      value: function() {
        intentUrls.push((this as HTMLAnchorElement).href);
      }
    });
  });

  teardown(() => {
    if (element.parentNode != null) {
      element.parentNode.removeChild(element);
    }
    restoreAnchorClick();
  });

  suite('openSceneViewer', () => {
    test('preserves query parameters in model URLs', () => {
      element.src = 'https://example.com/model.gltf?token=foo';
      element.alt = 'Example model';
      (element as any)[$openSceneViewer]();

      expect(intentUrls.length).to.be.equal(1);

      const search = new URLSearchParams(new URL(intentUrls[0]).search);

      expect(search.get('token')).to.equal('foo');
    });

    test('keeps title and link when supplied', () => {
      element.src =
          'https://example.com/model.gltf?link=http://linkme.com&title=bar';
      element.alt = 'alt';
      (element as any)[$openSceneViewer]();

      expect(intentUrls.length).to.be.equal(1);

      const search = new URLSearchParams(new URL(intentUrls[0]).search);

      expect(search.get('title')).to.equal('bar');
      expect(search.get('link')).to.equal('http://linkme.com/');
    });

    test('sets sound and link to absolute URLs', () => {
      element.src =
          'https://example.com/model.gltf?link=foo.html&sound=bar.ogg';
      element.alt = 'alt';
      (element as any)[$openSceneViewer]();

      expect(intentUrls.length).to.be.equal(1);

      const search = new URLSearchParams(new URL(intentUrls[0]).search);

      // Tests run in different locations
      expect(search.get('sound')).to.contain('http://');
      expect(search.get('sound')).to.contain('/bar.ogg');
      expect(search.get('link')).to.contain('http://');
      expect(search.get('link')).to.contain('/foo.html');
    });

    test('strips hash params from SceneViewer model src', () => {
      element.src =
          'https://example.com/model.gltf#applePayButtonType=plain&checkoutTitle=TitleText';
      element.alt = 'alt';
      (element as any)[$openSceneViewer]();

      expect(intentUrls.length).to.be.equal(1);

      const search = new URLSearchParams(new URL(intentUrls[0]).search);
      const file = new URL(search.get('file') as any);

      expect(file.hash).to.equal('');
    });

    test('strips hash params but preserves query params', () => {
      element.src =
          'https://example.com/model.gltf?link=http://linkme.com&title=bar#applePayButtonType=plain&checkoutTitle=TitleText';
      element.alt = 'alt';
      (element as any)[$openSceneViewer]();

      expect(intentUrls.length).to.be.equal(1);

      const search = new URLSearchParams(new URL(intentUrls[0]).search);
      const file = new URL(search.get('file') as any);

      expect(file.hash).to.equal('');
      expect(search.get('title')).to.equal('bar');
      expect(search.get('link')).to.equal('http://linkme.com/');
    });

    test(
        'gracefully degrades to base model URI for multi-model scenes instead of crashing via blob:',
        async () => {
          element.src = assetPath('models/cube.gltf');
          const extra = document.createElement('extra-model');
          extra.setAttribute('src', assetPath('models/Horse.glb'));
          element.appendChild(extra);

          await waitForEvent(element, 'load');
          (element as any)[$openSceneViewer]();

          expect(intentUrls.length).to.be.equal(1);

          const search = new URLSearchParams(new URL(intentUrls[0]).search);
          const file = new URL(search.get('file') as any);

          // It must strictly equal the base model URL and NOT a blob URL
          expect(file.protocol).to.not.equal('blob:');
          expect(file.pathname).to.include('cube.gltf');
        });
  });

  suite('openQuickLook', () => {
    test(
        'restores the viewer after video texture USDZ conversion fails',
        async () => {
          element.shadowIntensity = 1;
          element.src = assetPath('models/cube.gltf');
          await waitForEvent(element, 'load');
          const texture =
              element.createVideoTexture(assetPath('models/lottie-logo.mp4'));
          element.model!.materials[0]
              .pbrMetallicRoughness.baseColorTexture.setTexture(texture);

          const scene = (element as any)[$scene];
          const parent = scene.models[0].parent;
          const shadowVisible = scene.shadow?.visible;
          expect(scene.shadow).to.not.be.null;
          expect(shadowVisible).to.be.true;
          const button = element.shadowRoot!.querySelector('.ar-button')!;
          button.classList.add('enabled');
          const progress = (element as any)[$progressTracker];
          expect(progress.ongoingActivityCount).to.equal(0);

          let thrown: unknown;
          try {
            await (element as any)[$openIOSARQuickLook]();
          } catch (error) {
            thrown = error;
          }

          expect(thrown).to.be.instanceOf(Error);
          expect((thrown as Error).message)
              .to.include('No valid image data found');
          expect([
            scene.models[0].parent === parent,
            scene.shadow?.visible === shadowVisible,
            progress.ongoingActivityCount === 0,
            button.classList.contains('enabled'),
          ]).to.deep.equal([true, true, true, true]);
        });

    test('sets hash for fixed scale', () => {
      element.src = 'https://example.com/model.gltf';
      element.iosSrc = 'https://example.com/model.usdz';
      element.arScale = 'fixed';
      (element as any)[$openIOSARQuickLook]();

      expect(intentUrls.length).to.be.equal(1);

      const url = new URL(intentUrls[0]);

      expect(url.pathname).equal('/model.usdz');
      expect(url.hash).to.equal('#allowsContentScaling=0');
    });

    test('keeps original hash too', () => {
      element.src = 'https://example.com/model.gltf';
      element.iosSrc =
          'https://example.com/model.usdz#custom=path-to-banner.html';
      element.arScale = 'fixed';
      (element as any)[$openIOSARQuickLook]();

      expect(intentUrls.length).to.be.equal(1);

      const url = new URL(intentUrls[0]);

      expect(url.pathname).equal('/model.usdz');
      expect(url.hash).to.equal(
          '#custom=path-to-banner.html&allowsContentScaling=0');
    });

    test('replicate src hash to usdz blob url', async () => {
      element.src =
          assetPath('models/cube.gltf') + '#custom=path-to-banner.html';
      element.arModes = 'webxr scene-viewer quick-look';

      await (element as any)[$openIOSARQuickLook]();

      expect(intentUrls.length).to.be.equal(1);

      const url = new URL(intentUrls[0]);

      expect(url.protocol).to.equal('blob:');

      expect(url.hash).to.equal('#custom=path-to-banner.html');
    });

    test(
        'replicate src hash to usdz blob and set hash for fixed scale',
        async () => {
          element.src =
              assetPath('models/cube.gltf') + '#custom=path-to-banner.html';
          element.arModes = 'webxr scene-viewer quick-look';
          element.arScale = 'fixed';

          await (element as any)[$openIOSARQuickLook]();

          expect(intentUrls.length).to.be.equal(1);

          const url = new URL(intentUrls[0]);

          expect(url.protocol).to.equal('blob:');

          expect(url.hash).to.equal(
              '#custom=path-to-banner.html&allowsContentScaling=0');
        });
  });

  suite('prepareUSDZ placement', () => {
    const readUsda = async (url: string) => {
      try {
        const response = await fetch(url);
        const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
        return strFromU8(files['model.usda']);
      } finally {
        URL.revokeObjectURL(url);
      }
    };

    const transforms = (usda: string) => usda.split('\n').filter(
        line => line.includes('matrix4d xformOp:transform'));

    for (const src
             of [assetPath('models/cube.gltf'),
                 assetPath('models/offcenter-cube.gltf')]) {
      test(`preserves transforms and viewer state for ${src}`, async () => {
        element.src = src;
        element.orientation = '15deg 25deg 35deg';
        await waitForEvent(element, 'load');
        await element.updateComplete;

        const scene = element[$scene];
        const model = scene.models[0];
        const position = model.position.clone();
        const quaternion = model.quaternion.clone();
        const scale = model.scale.clone();
        const targetPosition = scene.target.position.clone();

        const floor = await readUsda(await (element as any).prepareUSDZ());
        expect(floor).to.include('preliminary:anchoring:type = "plane"');
        expect(floor).to.include(
            'preliminary:planeAnchoring:alignment = "horizontal"');
        expect(transforms(floor)).not.to.be.empty;

        element.arPlacement = 'wall';
        element.resetTurntableRotation(0.7);
        const wall = await readUsda(await (element as any).prepareUSDZ());
        expect(wall).not.to.include('preliminary:anchoring:type');
        expect(wall).not.to.include('preliminary:planeAnchoring:alignment');
        expect(transforms(wall)).to.deep.equal(transforms(floor));

        element.resetTurntableRotation(1.3);
        const rotatedWall =
            await readUsda(await (element as any).prepareUSDZ());
        expect(transforms(rotatedWall)).to.deep.equal(transforms(wall));
        expect(element.turntableRotation).to.equal(1.3);
        expect(model.parent).to.equal(scene.target);
        expect(model.position.equals(position)).to.be.true;
        expect(model.quaternion.equals(quaternion)).to.be.true;
        expect(model.scale.equals(scale)).to.be.true;
        expect(scene.target.position.equals(targetPosition)).to.be.true;
      });
    }
  });

  suite('prepareUSDZ compressed textures', () => {
    const exportUsdzFiles = async () => {
      const url = await (element as any).prepareUSDZ();
      try {
        const response = await fetch(url);
        return unzipSync(new Uint8Array(await response.arrayBuffer()));
      } finally {
        URL.revokeObjectURL(url);
      }
    };

    const readPngPixels = async (bytes: Uint8Array) => {
      const bitmap = await createImageBitmap(new Blob([bytes]));
      try {
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(bitmap, 0, 0);
        const {data} = context.getImageData(0, 0, bitmap.width, bitmap.height);
        return {width: bitmap.width, height: bitmap.height, data};
      } finally {
        bitmap.close();
      }
    };

    test(
        'exports KTX2 textures as PNGs capped at max texture size with correct color spaces',
        async () => {
          element.src = assetPath('models/BarramundiFish.mixed.glb');
          element.arUsdzMaxTextureSize = '256';
          await waitForEvent(element, 'load');

          const originalColorSpaces = new Map<Texture, string>();
          element[$scene].models[0].traverse((object) => {
            const material = (object as Mesh).material as
                MeshStandardMaterial | undefined;
            if (material?.isMeshStandardMaterial) {
              for (const texture
                       of [material.map, material.normalMap,
                           material.roughnessMap, material.metalnessMap,
                           material.aoMap]) {
                if (texture != null) {
                  originalColorSpaces.set(texture, texture.colorSpace);
                }
              }
            }
          });

          const files = await exportUsdzFiles();

          // Original texture colorSpace values must be restored after export.
          for (const [texture, colorSpace] of originalColorSpaces) {
            expect(texture.colorSpace).to.equal(colorSpace);
          }

          const usda = strFromU8(files['model.usda']);
          const colorSpaces = new Map<string, string>();
          const shaderPattern =
              /def Shader "Texture_\d+_(\w+)"[\s\S]*?token inputs:sourceColorSpace = "([^"]+)"/g;
          let match: RegExpExecArray|null;
          while ((match = shaderPattern.exec(usda)) !== null) {
            colorSpaces.set(match[1], match[2]);
          }
          expect(colorSpaces.get('diffuse')).to.equal('sRGB');
          expect(colorSpaces.get('normal')).to.equal('raw');
          expect(colorSpaces.get('roughness')).to.equal('raw');
          expect(colorSpaces.get('occlusion')).to.equal('raw');

          const textures =
              Object.keys(files).filter(name => name.endsWith('.png'));
          expect(textures).not.to.be.empty;

          for (const name of textures) {
            const {width, height, data} = await readPngPixels(files[name]);
            // Source textures are 2048x2048.
            expect(width).to.equal(256);
            expect(height).to.equal(256);

            // The decompressed texture must contain actual image data.
            expect(data.some((value, i) => i % 4 !== 3 && value > 0))
                .to.be.true;
          }
        });

    test(
        'preserves aspect ratio and alpha for non-square semi-transparent KTX2 textures',
        async () => {
          element.src = assetPath('models/cube.gltf');
          element.arUsdzMaxTextureSize = '256';
          await waitForEvent(element, 'load');

          // 2048x1024 texture with alpha channel.
          const nonSquareTexture = await element.createTexture(
              assetPath(
                  'models/glTF-Sample-Assets/Models/StainedGlassLamp/glTF-KTX-BasisU/StainedGlassLamp_glass_basecolor-alpha.ktx2'),
              'image/ktx2');
          element.model!.materials[0]
              .pbrMetallicRoughness.baseColorTexture.setTexture(
                  nonSquareTexture);

          const nonSquareFiles = await exportUsdzFiles();
          const nonSquarePngs =
              Object.keys(nonSquareFiles).filter(name => name.endsWith('.png'));
          expect(nonSquarePngs).to.have.lengthOf(1);

          const nonSquareImage =
              await readPngPixels(nonSquareFiles[nonSquarePngs[0]]);
          expect(nonSquareImage.width).to.equal(256);
          expect(nonSquareImage.height).to.equal(128);
          expect(nonSquareImage.data.some((v, i) => i % 4 === 3 && v === 0))
              .to.be.true;
          expect(nonSquareImage.data.some(
                     (v, i) => i % 4 === 3 && v > 0 && v < 255))
              .to.be.true;

          // Semi-transparent texture compared against its PNG reference to
          // ensure RGB channels are not blown out by premultiplied alpha.
          const semiTransparentTexture = await element.createTexture(
              assetPath(
                  'models/glTF-Sample-Assets/Models/StainedGlassLamp/glTF-KTX-BasisU/StainedGlassLamp_grill_basecolor-alpha.ktx2'),
              'image/ktx2');
          element.model!.materials[0]
              .pbrMetallicRoughness.baseColorTexture.setTexture(
                  semiTransparentTexture);

          const grillFiles = await exportUsdzFiles();
          const grillPngs =
              Object.keys(grillFiles).filter(name => name.endsWith('.png'));
          expect(grillPngs).to.have.lengthOf(1);
          const grillImage = await readPngPixels(grillFiles[grillPngs[0]]);
          expect(grillImage.width).to.equal(256);
          expect(grillImage.height).to.equal(256);

          const refResponse = await fetch(assetPath(
              'models/glTF-Sample-Assets/Models/StainedGlassLamp/glTF/StainedGlassLamp_grill_basecolor-alpha.png'));
          const refBitmap = await createImageBitmap(await refResponse.blob());
          let refData: Uint8ClampedArray;
          try {
            const refCanvas = document.createElement('canvas');
            refCanvas.width = 256;
            refCanvas.height = 256;
            const refContext = refCanvas.getContext('2d')!;
            refContext.drawImage(refBitmap, 0, 0, 256, 256);
            refData = refContext.getImageData(0, 0, 256, 256).data;
          } finally {
            refBitmap.close();
          }

          let semiCount = 0;
          let rgbErrorSum = 0;
          for (let i = 0; i < refData.length; i += 4) {
            const refAlpha = refData[i + 3];
            if (refAlpha > 20 && refAlpha < 235) {
              semiCount++;
              rgbErrorSum += Math.abs(grillImage.data[i] - refData[i]) +
                  Math.abs(grillImage.data[i + 1] - refData[i + 1]) +
                  Math.abs(grillImage.data[i + 2] - refData[i + 2]);
            }
          }
          expect(semiCount).to.be.greaterThan(1000);
          const meanChannelError = rgbErrorSum / (semiCount * 3);
          expect(meanChannelError).to.be.lessThan(10);
        });
  });

  test('does not throw when AR renderer is unavailable', async () => {
    const renderer = element[$renderer];
    const {arRenderer} = renderer;
    renderer.arRenderer = null as any;
    try {
      element.src = assetPath('models/cube.gltf');
      element.ar = true;
      await element.updateComplete;
      await (element as any)[$selectARMode]();
    } finally {
      renderer.arRenderer = arRenderer;
    }
  });

  suite('shows the AR button', () => {
    setup(async () => {
      element.ar = true;
      element.src = assetPath('models/Astronaut.glb');

      await waitForEvent(element, 'poster-dismissed');
    });

    test('on Android', () => {
      expect(element.canActivateAR).to.be.equal(IS_ANDROID);
    });

    // This only works on a physical iOS device, not an emulated one.
    test.skip('with an ios-src on iOS', async () => {
      element.iosSrc = assetPath('models/Astronaut.usdz');
      await rafPasses();
      expect(element.canActivateAR).to.be.equal(IS_ANDROID || IS_IOS);
    });
  });
});
