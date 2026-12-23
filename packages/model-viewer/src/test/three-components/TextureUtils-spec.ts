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
import {Cache, CubeReflectionMapping, EquirectangularReflectionMapping, WebGLRenderer} from 'three';

import {DEFAULT_KTX2_TRANSCODER_LOCATION} from '../../features/loading.js';
import {CachingGLTFLoader, ktx2Loader} from '../../three-components/CachingGLTFLoader.js';
import {Renderer} from '../../three-components/Renderer.js';
import TextureUtils from '../../three-components/TextureUtils.js';
import {assetPath} from '../helpers.js';

// Reuse the same canvas as to not stress the WebGL
// context limit
const canvas = document.createElement('canvas');
const EQUI_URL = assetPath('environments/spruit_sunrise_1k_LDR.jpg');
const HDR_EQUI_URL = assetPath('environments/spruit_sunrise_1k_HDR.hdr');
const KTX2_URL = assetPath('models/CesiumLogoFlat.ktx2');
// three.js example texture (examples/textures/ktx2/2d_uastc_hdr4x4.ktx2, MIT).
const KTX2_UASTC_HDR_URL = assetPath('models/UASTC_HDR_4x4.ktx2');

suite('Lottie loader import', () => {
  test('preserves the Webpack and Vite directives', () => {
    const loaderImport =
        TextureUtils.prototype.getLottieLoader.toString().match(
            /import\(([^)]*this\.lottieLoaderUrl)\)/);
    expect(loaderImport?.[1]).to.include('webpackIgnore: true');
    expect(loaderImport?.[1]).to.include('@vite-ignore');
  });
});

suite('TextureUtils', () => {
  let threeRenderer: WebGLRenderer;

  suiteSetup(function() {
    if (!Renderer.singleton.canRender) {
      this.skip();
    }
    // The threeRenderer can retain state, so these tests have the possibility
    // of getting different results in different orders. However, our use of the
    // threeRenderer *should* always return its state to what it was before to
    // avoid this kind of problem (and many other headaches).
    threeRenderer = new WebGLRenderer({canvas});
    threeRenderer.debug.checkShaderErrors = true;
    CachingGLTFLoader.setKTX2TranscoderLocation(
        DEFAULT_KTX2_TRANSCODER_LOCATION);
    CachingGLTFLoader.initializeKTX2Loader(threeRenderer);
  });

  suiteTeardown(() => {
    // Ensure we free up memory from loading large environment maps:
    Cache.clear();
    threeRenderer.dispose();
  });

  let textureUtils: TextureUtils;

  setup(() => {
    textureUtils = new TextureUtils(threeRenderer);
  });

  teardown(async () => {
    await textureUtils.dispose();
  });


  suite('load', () => {
    test('loads a valid texture from URL', async () => {
      const texture = await textureUtils.loadEquirect(EQUI_URL);
      texture.dispose();
      expect(texture.isTexture).to.be.ok;
      expect(texture.name).to.be.eq(EQUI_URL);
      expect(texture.mapping).to.be.eq(EquirectangularReflectionMapping);
    });
    test(
        'decodes a gainmap and disposes intermediate render targets',
        async () => {
          const GAINMAP_URL =
              assetPath('environments/spruit_sunrise_1k_HDR.jpg');
          const THREE = await import('three');
          let disposeCount = 0;
          const originalDispose = THREE.WebGLRenderTarget.prototype.dispose;
          THREE.WebGLRenderTarget.prototype.dispose = function() {
            disposeCount++;
            return originalDispose.call(this);
          };

          try {
            const texture = await textureUtils.loadEquirect(GAINMAP_URL);
            texture.dispose();
            expect(disposeCount).to.be.greaterThan(0);
          } finally {
            THREE.WebGLRenderTarget.prototype.dispose = originalDispose;
          }
        });
    test('loads a valid KTX2 texture from URL', async () => {
      const texture = await textureUtils.loadImage(KTX2_URL, false);
      texture.dispose();
      expect(texture.isTexture).to.be.ok;
      expect(texture.name).to.be.eq(KTX2_URL);
    });
    test('transcodes a UASTC HDR KTX2 texture', async () => {
      // Force the transcoder path. GPUs with native ASTC HDR upload these
      // files directly and never exercise the transcoder.
      const workerConfig = (ktx2Loader as any).workerConfig;
      const astcHDRSupported = workerConfig.astcHDRSupported;
      workerConfig.astcHDRSupported = false;
      try {
        const texture = await textureUtils.loadImage(KTX2_UASTC_HDR_URL, false);
        texture.dispose();
        expect(texture.isTexture).to.be.ok;
      } finally {
        workerConfig.astcHDRSupported = astcHDRSupported;
      }
    });
    test('loads a valid HDR texture from URL', async () => {
      const texture = await textureUtils.loadEquirect(HDR_EQUI_URL);
      texture.dispose();
      expect(texture.isTexture).to.be.ok;
      expect(texture.name).to.be.eq(HDR_EQUI_URL);
      expect(texture.mapping).to.be.eq(EquirectangularReflectionMapping);
    });
    test('throws on invalid URL', async () => {
      try {
        await textureUtils.loadEquirect('');
        expect(false).to.be.ok;
      } catch {
        expect(true).to.be.ok;
      }
    });
    test('throws if texture not found', async () => {
      try {
        await textureUtils.loadEquirect('./nope.png');
        expect(false).to.be.ok;
      } catch {
        expect(true).to.be.ok;
      }
    });
  });

  suite('generating an environment map and skybox', () => {
    test('returns an environmentMap and skybox texture from url', async () => {
      const textures =
          await textureUtils.generateEnvironmentMapAndSkybox(EQUI_URL);

      const skybox = textures.skybox!;
      const environment = textures.environmentMap;

      expect(skybox.isTexture).to.be.ok;
      expect(environment.isTexture).to.be.ok;

      expect(skybox.name).to.be.eq(EQUI_URL);
      expect(skybox.mapping).to.be.eq(EquirectangularReflectionMapping);

      expect(environment.name).to.be.eq(EQUI_URL);
      expect(environment.mapping).to.be.eq(EquirectangularReflectionMapping);
    });

    test('retries a url whose earlier load failed', async () => {
      const realLoadEquirect = textureUtils.loadEquirect.bind(textureUtils);
      let calls = 0;
      textureUtils.loadEquirect = async (url: string) => {
        calls++;
        if (calls === 1) {
          throw new Error('network error');
        }
        return realLoadEquirect(url);
      };

      let failed = false;
      try {
        await textureUtils.generateEnvironmentMapAndSkybox(EQUI_URL);
      } catch {
        failed = true;
      }
      expect(failed).to.be.eq(true);

      const textures =
          await textureUtils.generateEnvironmentMapAndSkybox(EQUI_URL);

      expect(textures.environmentMap.name).to.be.eq(EQUI_URL);
      expect(textures.skybox!.name).to.be.eq(EQUI_URL);
    });

    test(
        'returns an environmentMap and skybox texture from an HDR url',
        async () => {
          const textures =
              await textureUtils.generateEnvironmentMapAndSkybox(HDR_EQUI_URL);

          const skybox = textures.skybox!;
          const environment = textures.environmentMap;

          expect(skybox.isTexture).to.be.ok;
          expect(environment.isTexture).to.be.ok;

          expect(skybox.name).to.be.eq(HDR_EQUI_URL);
          expect(skybox.mapping).to.be.eq(EquirectangularReflectionMapping);

          expect(environment.name).to.be.eq(HDR_EQUI_URL);
          expect(environment.mapping)
              .to.be.eq(EquirectangularReflectionMapping);
        });

    test(
        'returns an environmentMap and skybox texture from two urls',
        async () => {
          const textures = await textureUtils.generateEnvironmentMapAndSkybox(
              EQUI_URL, HDR_EQUI_URL);

          const skybox = textures.skybox!;
          const environment = textures.environmentMap;

          expect(skybox.isTexture).to.be.ok;
          expect(environment.isTexture).to.be.ok;

          expect(skybox.name).to.be.eq(EQUI_URL);
          expect(skybox.mapping).to.be.eq(EquirectangularReflectionMapping);

          expect(environment.name).to.be.eq(HDR_EQUI_URL);
          expect(environment.mapping)
              .to.be.eq(EquirectangularReflectionMapping);
        });

    test('throws if given an invalid url', async () => {
      try {
        await textureUtils.generateEnvironmentMapAndSkybox();
        expect(false).to.be.ok;
      } catch {
        expect(true).to.be.ok;
      }
    });
  });

  suite('dynamically generating environment maps', () => {
    test('creates a cubemap render target with PMREM by default', async () => {
      const environment =
          (await textureUtils.generateEnvironmentMapAndSkybox()).environmentMap;

      expect(environment.name).to.be.eq('neutral');
      expect(environment.mapping).to.be.eq(CubeReflectionMapping);
    });

    test('creates a cubemap render target with PMREM for neutral', async () => {
      const environment =
          (await textureUtils.generateEnvironmentMapAndSkybox(null, 'neutral'))
              .environmentMap;

      expect(environment.name).to.be.eq('neutral');
      expect(environment.mapping).to.be.eq(CubeReflectionMapping);
    });

    test('creates a cubemap render target with PMREM for legacy', async () => {
      const environment =
          (await textureUtils.generateEnvironmentMapAndSkybox(null, 'legacy'))
              .environmentMap;

      expect(environment.name).to.be.eq('legacy');
      expect(environment.mapping).to.be.eq(CubeReflectionMapping);
    });
  });
});
