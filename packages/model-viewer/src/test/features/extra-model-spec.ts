/* @license
 * Copyright 2026 Google LLC. All Rights Reserved.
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
import {Object3D} from 'three';

import {$scene} from '../../model-viewer-base.js';
import {ModelViewerElement} from '../../model-viewer.js';
import {CachingGLTFLoader} from '../../three-components/CachingGLTFLoader.js';
import {Hotspot} from '../../three-components/Hotspot.js';
import {timePasses, waitForEvent} from '../../utilities.js';
import {assetPath} from '../helpers.js';

const CUBE_GLB_PATH = assetPath('models/cube.gltf');

suite('ExtraModel', () => {
  let element: ModelViewerElement;

  setup(async () => {
    element = new ModelViewerElement();
    document.body.appendChild(element);
    await timePasses();
  });

  teardown(() => {
    CachingGLTFLoader.clearCache();
    if (element.parentNode != null) {
      element.parentNode.removeChild(element);
    }
  });

  suite('declarative transforms', () => {
    test('appends extra-model and loads multiple mesh components', async () => {
      element.loading = 'eager';
      element.src = CUBE_GLB_PATH;

      const extra = document.createElement('extra-model');
      extra.setAttribute('src', CUBE_GLB_PATH);
      element.appendChild(extra);

      await waitForEvent(element, 'load');

      const scene = (element as any)[$scene];
      expect(scene).to.be.ok;
      expect(scene._models.length).to.equal(2);
    });

    test('removes extra-model and updates the scene', async () => {
      element.loading = 'eager';
      element.src = CUBE_GLB_PATH;

      const extra = document.createElement('extra-model');
      extra.setAttribute('src', CUBE_GLB_PATH);
      element.appendChild(extra);

      await waitForEvent(element, 'load');

      const scene = (element as any)[$scene];
      expect(scene._models.length).to.equal(2);

      const loadEvent = waitForEvent(element, 'load');
      element.removeChild(extra);
      await loadEvent;

      expect(scene._models.length).to.equal(1);
    });

    test('removes all extra-models when src is null', async () => {
      element.loading = 'eager';

      const extra = document.createElement('extra-model');
      extra.setAttribute('src', CUBE_GLB_PATH);
      element.appendChild(extra);

      await waitForEvent(element, 'load');

      const scene = (element as any)[$scene];
      expect(scene._models.length).to.equal(1);

      element.removeChild(extra);
      await timePasses();

      expect(scene._models.length).to.equal(0);
      expect(scene.extraUrls.length).to.equal(0);
    });

    test('updates position dynamically when offset changes', async () => {
      element.loading = 'eager';
      element.src = CUBE_GLB_PATH;

      const extra = document.createElement('extra-model');
      extra.setAttribute('src', CUBE_GLB_PATH);
      extra.setAttribute('offset', '1 0 0');
      element.appendChild(extra);

      await waitForEvent(element, 'load');

      const scene = (element as any)[$scene];
      expect(scene._models[1].position.x).to.equal(1);

      // Update dynamically
      extra.setAttribute('offset', '5 0 0');
      await timePasses();  // coordinates sync internally

      expect(scene._models[1].position.x).to.equal(5);
    });

    test('normalizes offset lengths with units to meters', async () => {
      element.loading = 'eager';
      element.src = CUBE_GLB_PATH;

      const extra = document.createElement('extra-model');
      extra.setAttribute('src', CUBE_GLB_PATH);
      // 200cm -> 2m, 1000mm -> 1m, explicit meters stay as-is.
      extra.setAttribute('offset', '200cm 1000mm -1.5m');
      element.appendChild(extra);

      await waitForEvent(element, 'load');

      const scene = (element as any)[$scene];
      expect(scene._models[1].position.x).to.be.closeTo(2, 0.001);
      expect(scene._models[1].position.y).to.be.closeTo(1, 0.001);
      expect(scene._models[1].position.z).to.be.closeTo(-1.5, 0.001);

      // Bare numbers are still treated as meters.
      extra.setAttribute('offset', '3 0 0');
      await timePasses();

      expect(scene._models[1].position.x).to.be.closeTo(3, 0.001);
    });

    test(
        'applies orientation as rotation on the model quaternion', async () => {
          element.loading = 'eager';
          element.src = CUBE_GLB_PATH;

          const extra = document.createElement('extra-model');
          extra.setAttribute('src', CUBE_GLB_PATH);
          // yaw = 90deg (third term in roll/pitch/yaw) → Euler(0, π/2, 0,
          // 'YXZ') → quaternion.y ≈ 0.707, quaternion.w ≈ 0.707
          extra.setAttribute('orientation', '0deg 0deg 90deg');
          element.appendChild(extra);

          await waitForEvent(element, 'load');

          const scene = (element as any)[$scene];
          const q = scene._models[1].quaternion;
          expect(q.y).to.be.closeTo(Math.sin(Math.PI / 4), 0.001);
          expect(q.w).to.be.closeTo(Math.cos(Math.PI / 4), 0.001);

          // Update dynamically
          extra.setAttribute('orientation', '0deg 0deg 0deg');
          await timePasses();

          expect(scene._models[1].quaternion.y).to.be.closeTo(0, 0.001);
          expect(scene._models[1].quaternion.w).to.be.closeTo(1, 0.001);
        });

    test(
        'does not calculate bounding box synchronously when offset changes',
        async () => {
          element.loading = 'eager';
          element.src = CUBE_GLB_PATH;

          const extra = document.createElement('extra-model');
          extra.setAttribute('src', CUBE_GLB_PATH);
          extra.setAttribute('offset', '1 0 0');
          element.appendChild(extra);

          await waitForEvent(element, 'load');
          const scene = (element as any)[$scene];

          // Ensure bounds are clean initially
          scene.updateBoundingBoxAndShadowIfDirty();
          const oldMaxX = scene.boundingBox.max.x;

          // Change offset
          extra.setAttribute('offset', '10 0 0');
          await timePasses();  // allow MutationObserver to trigger
                               // updateModelTransforms

          // The bounds should be dirty, but the actual boundingBox value hasn't
          // mathematically updated yet!
          expect(scene.boundsAndShadowDirty).to.be.true;
          expect(scene.boundingBox.max.x).to.equal(oldMaxX);

          // However, reading via getDimensions flushes it
          element.getDimensions();
          expect(scene.boundsAndShadowDirty).to.be.false;
          expect(scene.boundingBox.max.x).to.be.greaterThan(oldMaxX);
        });
  });

  suite('animation duration syncing', () => {
    test(
        'duration reflects the longest animation across all models',
        async () => {
          element.loading = 'eager';
          element.src = CUBE_GLB_PATH;  // Base model has no animation

          const extra = document.createElement('extra-model');
          extra.setAttribute('src', assetPath('models/Horse.glb'));
          extra.setAttribute('animation-name', 'horse_A_');
          element.appendChild(extra);

          await waitForEvent(element, 'load');
          element.play();
          await timePasses();  // Allow play state to initialize
                               // AnimationActions

          expect(element.duration)
              .to.be.greaterThan(0);  // Should be ~1 second (Horse animation)
        });
  });

  suite('hotspot attachment', () => {
    test(
        'data-model-index forces hotspot attachment to extra model',
        async () => {
          element.loading = 'eager';
          element.src = CUBE_GLB_PATH;

          const extra = document.createElement('extra-model');
          extra.setAttribute('src', CUBE_GLB_PATH);
          extra.setAttribute('offset', '5 0 0');
          element.appendChild(extra);

          const hotspot = document.createElement('button');
          hotspot.slot = 'hotspot-test';
          hotspot.setAttribute('data-model-index', '1');
          // Legacy 8-number string implies index 0 (base model). It should be
          // overridden!
          hotspot.setAttribute('data-surface', '0 0 10 11 12 0.3 0.3 0.4');
          element.appendChild(hotspot);

          await waitForEvent(element, 'load');

          const scene = (element as any)[$scene];

          // Find the internal Hotspot instance by checking children for the
          // annotation wrapper class
          const hotspotNode = scene._models[1].children.find(
              (c: any) => c.element &&
                  c.element.classList.contains('annotation-wrapper'));

          // Assert it is reparented to the extra model, NOT the base model
          expect(hotspotNode).to.be.ok;
          expect(hotspotNode.parent).to.equal(scene._models[1]);

          // Assert the internal modelIndex was coerced
          expect(hotspotNode.modelIndex).to.equal(1);
        });

    suite('after loading another model', () => {
      let extra: HTMLElement;
      let hotspot: HTMLElement;

      const extraModel = (): Object3D => (element as any)[$scene]._models[1];

      const attachedHotspots = (parent: Object3D) =>
          parent.children.filter((child) => child instanceof Hotspot);

      setup(async () => {
        element.loading = 'eager';
        element.src = CUBE_GLB_PATH;

        extra = document.createElement('extra-model');
        extra.setAttribute('src', CUBE_GLB_PATH);
        element.appendChild(extra);

        hotspot = document.createElement('button');
        hotspot.slot = 'hotspot-test';
        hotspot.setAttribute('data-model-index', '1');
        hotspot.setAttribute('data-position', '1m 2m 3m');
        element.appendChild(hotspot);

        await waitForEvent(element, 'load');
        expect(attachedHotspots(extraModel()).length).to.equal(1);
      });

      const expectAttachedTo = (parent: Object3D) => {
        const hotspots = attachedHotspots(parent);
        expect(hotspots.length).to.equal(1);
        expect(hotspots[0].position.toArray()).to.eql([1, 2, 3]);
      };

      test('stays on the extra model when src changes', async () => {
        const loadEvent = waitForEvent(element, 'load');
        element.src = assetPath('models/cubes.gltf');
        await loadEvent;

        expectAttachedTo(extraModel());
      });

      test('moves to the new extra model when its src changes', async () => {
        const loadEvent = waitForEvent(element, 'load');
        extra.setAttribute('src', assetPath('models/cubes.gltf'));
        await loadEvent;

        expectAttachedTo(extraModel());
      });

      test('moves to the scene if the extra model is removed', async () => {
        const loadEvent = waitForEvent(element, 'load');
        element.removeChild(extra);
        await loadEvent;

        expectAttachedTo(element[$scene].target);
        element.removeChild(hotspot);
        await timePasses();
        expect(attachedHotspots(element[$scene].target).length).to.equal(0);
      });

      test(
          'keeps wrapper mounted and updates visibility attribute',
          async () => {
            hotspot.setAttribute('data-visibility-attribute', 'visible');

            const scene = element[$scene];
            const [hotspotNode] = attachedHotspots(extraModel());
            expect(hotspotNode.element.parentNode)
                .to.equal(scene.annotationRenderer.domElement);

            // Force visibility update after reparenting via src change
            const loadEvent = waitForEvent(element, 'load');
            element.src = assetPath('models/cubes.gltf');
            await loadEvent;

            const [reattached] = attachedHotspots(extraModel());
            expect(reattached.element.parentNode)
                .to.equal(scene.annotationRenderer.domElement);

            reattached.hide();
            expect(hotspot.hasAttribute('data-visible')).to.be.false;
            reattached.show();
            expect(hotspot.hasAttribute('data-visible')).to.be.true;
          });

      test('forHotspots visits each hotspot once even when reparenting', () => {
        const scene = element[$scene];
        const [hotspotNode] = attachedHotspots(extraModel());
        scene.target.add(hotspotNode);

        let visits = 0;
        scene.forHotspots((h) => {
          visits++;
          scene.updateHotspotAttachment(h);
        });

        expect(visits).to.equal(1);
        expect(hotspotNode.parent).to.equal(extraModel());
      });

      test(
          'clears stale surface mesh when extra model is removed', async () => {
            const surfaceHotspot = document.createElement('button');
            surfaceHotspot.slot = 'hotspot-surface';
            surfaceHotspot.setAttribute('data-model-index', '1');
            surfaceHotspot.setAttribute(
                'data-surface', '0 0 10 11 12 0.3 0.3 0.4');
            element.appendChild(surfaceHotspot);
            await timePasses();

            const [bound] =
                attachedHotspots(extraModel()).filter((h) => h.surface != null);
            expect(bound.mesh).to.be.ok;

            const loadEvent = waitForEvent(element, 'load');
            element.removeChild(extra);
            await loadEvent;

            expect(bound.parent).to.equal(element[$scene].target);
            expect(bound.mesh).to.be.undefined;
            expect(bound.tri).to.be.undefined;
            expect(bound.bary).to.be.undefined;
          });
    });
  });
});
