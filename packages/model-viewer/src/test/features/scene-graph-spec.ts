/* @license
 * Copyright 2020 Google LLC. All Rights Reserved.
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
import {Mesh, MeshPhysicalMaterial, MeshStandardMaterial} from 'three';

import {$currentGLTF} from '../../features/scene-graph.js';
import {$primitivesList} from '../../features/scene-graph/model.js';
import {PrimitiveNode} from '../../features/scene-graph/nodes/primitive-node.js';
import {$renderer, $scene} from '../../model-viewer-base.js';
import {ModelViewerElement} from '../../model-viewer.js';
import {ModelViewerGLTFInstance} from '../../three-components/gltf-instance/ModelViewerGLTFInstance.js';
import {ModelScene} from '../../three-components/ModelScene.js';
import {waitForEvent} from '../../utilities.js';
import {assetPath, rafPasses} from '../helpers.js';

const ASTRONAUT_GLB_PATH = assetPath('models/Astronaut.glb');
const HORSE_GLB_PATH = assetPath('models/Horse.glb');
const CUBES_GLB_PATH = assetPath('models/cubes.gltf');  // has variants
const MESH_PRIMITIVES_GLB_PATH =
    assetPath('models/MeshPrimitivesVariants.glb');   // has variants
const CUBE_GLB_PATH = assetPath('models/cube.gltf');  // has UV coords
const RIGGEDFIGURE_GLB_PATH = assetPath(
    'models/glTF-Sample-Assets/Models/RiggedFigure/glTF-Binary/RiggedFigure.glb');

function getGLTFRoot(scene: ModelScene, hasBeenExportedOnce = false) {
  // TODO: export is putting in an extra node layer, because the loader
  // gives us a Group, but if the exporter doesn't get a Scene, then it
  // wraps everything in an "AuxScene" node. Feels like a three.js bug.
  // With multi-model we added an extra grouping level globally.
  if (!hasBeenExportedOnce) {
    return scene.model!;
  }

  // If exported, check for the extra node wrapper (AuxScene or otherwise).
  if (scene.model!.children.length === 1 &&
      scene.model!.children[0].name.includes('AuxScene')) {
    return scene.model!.children[0];
  } else if (
      scene.model!.children.length > 0 && !scene.model!.userData.variants) {
    // Attempt unroll if it isn't an AuxScene but wraps
    if (scene.model!.children[0].children &&
        scene.model!.children[0].children.length > 0) {
      return scene.model!.children[0];
    }
  }

  return scene.model!;
}

// Four single-triangle primitives with distinct geometry attributes:
// 0: plain (no tangents, no vertex colors, smooth normals)
// 1: colored (no tangents, vertex colors, smooth normals)
// 2: flat (no tangents, no vertex colors, no normals -> flatShading)
// 3: tangent (explicit tangents, no vertex colors, smooth normals)
function geometryAttributeVariantsURL(): string {
  const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
  const normals = [0, 0, 1, 0, 0, 1, 0, 0, 1];
  const colors = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const tangents = [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1];
  const bytes = new Uint8Array(
      new Float32Array([...positions, ...normals, ...colors, ...tangents])
          .buffer);
  const gltf = {
    asset: {version: '2.0'},
    extensionsUsed: ['KHR_materials_variants', 'KHR_materials_clearcoat'],
    extensions: {
      KHR_materials_variants: {
        variants: [
          {name: 'Swap'},
          {name: 'SwapTangent'},
          {name: 'SwapFlat'},
          {name: 'Lazy'},
        ]
      }
    },
    scene: 0,
    scenes: [{nodes: [0, 1, 2, 3]}],
    nodes: [{mesh: 0}, {mesh: 1}, {mesh: 2}, {mesh: 3}],
    meshes: [
      {
        primitives: [{
          attributes: {POSITION: 0, NORMAL: 1},
          material: 0,
          extensions: {
            KHR_materials_variants: {
              mappings: [
                {material: 1, variants: [0]},
                {material: 3, variants: [1]},
                {material: 2, variants: [2]},
                {material: 4, variants: [3]},
              ]
            }
          }
        }]
      },
      {
        primitives: [{
          attributes: {POSITION: 0, NORMAL: 1, COLOR_0: 2},
          material: 1,
          extensions: {
            KHR_materials_variants: {
              mappings: [
                {material: 0, variants: [0]},
                {material: 4, variants: [3]},
              ]
            }
          }
        }]
      },
      {
        primitives: [{
          attributes: {POSITION: 0},
          material: 2,
          extensions: {
            KHR_materials_variants: {
              mappings: [{material: 0, variants: [0]}]
            }
          }
        }]
      },
      {
        primitives: [{
          attributes: {POSITION: 0, NORMAL: 1, TANGENT: 3},
          material: 3,
          extensions: {
            KHR_materials_variants: {
              mappings: [
                {material: 0, variants: [0]},
                {material: 4, variants: [3]},
              ]
            }
          }
        }]
      },
    ],
    materials: [
      {
        name: 'plain',
        extensions: {KHR_materials_clearcoat: {clearcoatFactor: 1}}
      },
      {name: 'colored'},
      {name: 'flat'},
      {name: 'tangent'},
      {
        name: 'lazy',
        extensions: {KHR_materials_clearcoat: {clearcoatFactor: 1}}
      },
    ],
    buffers: [{
      byteLength: bytes.length,
      uri: 'data:application/octet-stream;base64,' +
          btoa(String.fromCharCode(...bytes))
    }],
    bufferViews: [
      {buffer: 0, byteOffset: 0, byteLength: 36},
      {buffer: 0, byteOffset: 36, byteLength: 36},
      {buffer: 0, byteOffset: 72, byteLength: 36},
      {buffer: 0, byteOffset: 108, byteLength: 48},
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [1, 1, 0]
      },
      {bufferView: 1, componentType: 5126, count: 3, type: 'VEC3'},
      {bufferView: 2, componentType: 5126, count: 3, type: 'VEC3'},
      {bufferView: 3, componentType: 5126, count: 3, type: 'VEC4'},
    ],
  };
  return URL.createObjectURL(
      new Blob([JSON.stringify(gltf)], {type: 'model/gltf+json'}));
}

suite('SceneGraph', () => {
  let element: ModelViewerElement;

  setup(() => {
    element = new ModelViewerElement();
    document.body.insertBefore(element, document.body.firstChild);
  });

  teardown(() => {
    document.body.removeChild(element);
  });

  suite('scene export', () => {
    suite('transformations', () => {
      test(
          'setting scale before model loads has expected dimensions',
          async () => {
            element.scale = '1 2 3';
            element.src = CUBE_GLB_PATH;
            await waitForEvent(element, 'load');

            const dim = element.getDimensions();
            expect(dim.x).to.be.eq(1, 'x');
            expect(dim.y).to.be.eq(2, 'y');
            expect(dim.z).to.be.eq(3, 'z');
          });

      test('orientation is applied after scale', async () => {
        element.orientation = '90deg 90deg 90deg';
        element.scale = '1 2 3';
        element.src = CUBE_GLB_PATH;
        await waitForEvent(element, 'load');

        const dim = element.getDimensions();
        expect(dim.x).to.be.closeTo(1, 0.001, 'x');
        expect(dim.y).to.be.closeTo(3, 0.001, 'y');
        expect(dim.z).to.be.closeTo(2, 0.001, 'z');
      });

      test('exports and re-imports the rescaled model', async () => {
        element.scale = '1 2 3';
        element.src = CUBE_GLB_PATH;
        await waitForEvent(element, 'load');
        const exported = await element.exportScene({binary: true});
        const url = URL.createObjectURL(exported);
        element.scale = '1 1 1';
        element.src = url;
        await waitForEvent(element, 'load');
        await rafPasses();

        const dim = element.getDimensions();
        expect(dim.x).to.be.eq(1, 'x');
        expect(dim.y).to.be.eq(2, 'y');
        expect(dim.z).to.be.eq(3, 'z');
      });

      test('exports and re-imports the transformed model', async () => {
        element.orientation = '90deg 90deg 90deg';
        element.scale = '1 2 3';
        element.src = CUBE_GLB_PATH;
        await waitForEvent(element, 'load');
        const exported = await element.exportScene({binary: true});
        const url = URL.createObjectURL(exported);

        element.orientation = '0deg 0deg 0deg';
        element.scale = '1 1 1';
        element.src = url;
        await waitForEvent(element, 'load');
        await rafPasses();

        const dim = element.getDimensions();
        expect(dim.x).to.be.closeTo(1, 0.001, 'x');
        expect(dim.y).to.be.closeTo(3, 0.001, 'y');
        expect(dim.z).to.be.closeTo(2, 0.001, 'z');
      });
    });

    suite('with a loaded model', () => {
      setup(async () => {
        element.src = CUBES_GLB_PATH;

        await waitForEvent(element, 'load');
        await rafPasses();
      });

      test('exports the loaded model to GLTF', async () => {
        const exported = await element.exportScene({binary: false});
        expect(exported).to.be.not.undefined;
        expect(exported.size).to.be.greaterThan(500);
      });

      test('exports the loaded model to GLB', async () => {
        const exported = await element.exportScene({binary: true});
        expect(exported).to.be.not.undefined;
        expect(exported.size).to.be.greaterThan(500);
      });

      test('has variants', () => {
        const gltfRoot = getGLTFRoot(element[$scene]);

        expect(element[$scene].currentGLTF!.userData.variants.length)
            .to.be.eq(3);
        expect(gltfRoot.children[0].userData.variantMaterials.size).to.be.eq(3);
        expect(gltfRoot.children[1].userData.variantMaterials.size).to.be.eq(3);
      });

      test('updates shadows for fully transparent materials', async () => {
        element.variantName = 'Yellow Red';
        await waitForEvent(element, 'variant-applied');

        const scene = element[$scene];
        scene.setShadowIntensity(1);
        const renderer = element[$renderer].threeRenderer;
        const material = element.model!.getMaterialByName('red')!;
        // Sample each cube's footprint in the contact shadow texture.
        const shadowAlpha = (x: number) => {
          scene.renderShadow(renderer);
          const target = scene.shadow!['renderTarget']!;
          const pixel = new Uint8Array(4);
          renderer.readRenderTargetPixels(
              target,
              Math.floor(x * target.width),
              Math.floor(target.height / 2),
              1,
              1,
              pixel);
          return pixel[3];
        };

        expect(shadowAlpha(0.8)).to.be.greaterThan(0);
        material.setAlphaMode('BLEND');
        material.pbrMetallicRoughness.setBaseColorFactor([1, 0, 0, 0]);
        expect(shadowAlpha(0.8)).to.equal(0);
        expect(shadowAlpha(0.2)).to.be.greaterThan(0);

        element.variantName = null;
        await waitForEvent(element, 'variant-applied');
        expect(shadowAlpha(0.8)).to.be.greaterThan(0);
        element.variantName = 'Yellow Red';
        await waitForEvent(element, 'variant-applied');
        expect(shadowAlpha(0.8)).to.equal(0);

        material.pbrMetallicRoughness.setBaseColorFactor([1, 0, 0, 0.5]);
        expect(shadowAlpha(0.8)).to.be.greaterThan(0);
        material.pbrMetallicRoughness.setBaseColorFactor([1, 0, 0, -0.5]);
        expect(shadowAlpha(0.8)).to.equal(0);
        material.pbrMetallicRoughness.setBaseColorFactor([1, 0, 0, 0]);
        expect(shadowAlpha(0.8)).to.equal(0);
        material.setAlphaMode('OPAQUE');
        expect(shadowAlpha(0.8)).to.be.greaterThan(0);

        material.setAlphaMode('MASK');
        expect(shadowAlpha(0.8)).to.equal(0);
        material.pbrMetallicRoughness.setBaseColorFactor([1, 0, 0, 0.4]);
        expect(shadowAlpha(0.8)).to.equal(0);
        material.setAlphaCutoff(0.2);
        expect(shadowAlpha(0.8)).to.be.greaterThan(0);
        material.setAlphaCutoff(0.8);
        expect(shadowAlpha(0.8)).to.equal(0);
        material.setAlphaMode('OPAQUE');
        expect(shadowAlpha(0.8)).to.be.greaterThan(0);
      });

      test(
          'does not queue shadow re-renders on animated texture frames',
          async () => {
            const scene = element[$scene];
            scene.setShadowIntensity(1);
            const renderer = element[$renderer].threeRenderer;
            scene.renderShadow(renderer);
            expect(scene.shadow!.needsUpdate).to.be.false;

            const texture = element.createCanvasTexture();
            const animation = new EventTarget();
            Object.defineProperty(
                texture.source, 'animation', {value: animation});
            element.model!.materials[0]
                .pbrMetallicRoughness.baseColorTexture.setTexture(texture);
            expect(scene.shadow!.needsUpdate).to.be.false;

            animation.dispatchEvent(new CustomEvent('enterFrame'));
            expect(scene.shadow!.needsUpdate).to.be.false;
          });

      test('allows the scene graph to be manipulated', async () => {
        element.variantName = 'Yellow Red';
        await waitForEvent(element, 'variant-applied');

        const material =
            (element[$scene].model!.children[1] as Mesh).material as
            MeshStandardMaterial;

        const mat = element.model!.getMaterialByName('red')!;

        expect(mat.isActive).to.be.true;

        mat.pbrMetallicRoughness.setBaseColorFactor([0.5, 0.5, 0.5, 1]);

        const color = mat.pbrMetallicRoughness.baseColorFactor;

        expect(color).to.be.eql([0.5, 0.5, 0.5, 1]);

        console.log(material.name, ': actual material ', material.uuid);

        expect(material.color).to.include({r: 0.5, g: 0.5, b: 0.5});
      });

      test(
          `Setting variantName to null results in primitive
           reverting to default/initial material`,
          async () => {
            let primitiveNode: PrimitiveNode|null = null
            // Finds the first primitive with material 0 assigned.
            for (const primitive of element.model![$primitivesList]) {
              if (primitive.variantInfo != null &&
                  primitive.initialMaterialIdx === 0) {
                primitiveNode = primitive;
                break;
              }
            }

            expect(primitiveNode).to.not.be.null;

            // Switches to a new variant.
            element.variantName = 'Yellow Red';
            await waitForEvent(element, 'variant-applied');
            expect((primitiveNode!.mesh.material as MeshStandardMaterial).name)
                .equal('yellow');

            // Switches to null variant.
            element.variantName = null;
            await waitForEvent(element, 'variant-applied');
            expect((primitiveNode!.mesh.material as MeshStandardMaterial).name)
                .equal('purple');
          });

      test(
          'keeps material mappings when exporting a renamed variant',
          async () => {
            element.model!.updateVariantName('Purple Yellow', 'Renamed');
            const exported = await element.exportScene({binary: true});
            const url = URL.createObjectURL(exported);
            try {
              element.src = url;
              await waitForEvent(element, 'load');
              element.variantName = 'Renamed';
              await waitForEvent(element, 'variant-applied');
              const active = element.model!.materials.filter(m => m.isActive);
              expect(active.map(m => m.name))
                  .to.have.members(['purple', 'yellow']);
            } finally {
              URL.revokeObjectURL(url);
            }
          });

      test('exports and re-imports the model with variants', async () => {
        const exported = await element.exportScene({binary: true});
        const url = URL.createObjectURL(exported);
        element.src = url;
        await waitForEvent(element, 'load');
        await rafPasses();

        expect(element[$scene].currentGLTF!.userData.variants.length)
            .to.be.eq(3);
        const gltfRoot = getGLTFRoot(element[$scene], true);
        expect(gltfRoot.children[0].userData.variantMaterials.size).to.be.eq(3);
        expect(gltfRoot.children[1].userData.variantMaterials.size).to.be.eq(3);
      });

      test('keeps the normal scale when switching variants', async () => {
        const meshes = getGLTFRoot(element[$scene]).children as Mesh[];
        const normalScaleY = (mesh: Mesh) =>
            (mesh.material as MeshStandardMaterial).normalScale.y;
        // These primitives have no tangents, so three.js flips the normal
        // scale's y component of the materials it assigns to them.
        const initial = meshes.map(normalScaleY);
        expect(initial).to.be.eql([-1, -1]);
        const initialMaterials = meshes.map((mesh) => mesh.material);

        const variants = [
          'Yellow Red',
          'Purple Yellow',
          'Yellow Yellow',
          'Yellow Red',
          null
        ];
        for (const variant of variants) {
          element.variantName = variant;
          await waitForEvent(element, 'variant-applied');
          expect(meshes.map(normalScaleY), `variant ${variant}`)
              .to.be.eql(initial);
        }
        expect(meshes.map((mesh) => mesh.material))
            .to.have.ordered.members(initialMaterials);
      });
    });

    suite(
        'with variants shared across primitives with different attributes',
        () => {
          let modelUrl: string;

          setup(async () => {
            modelUrl = geometryAttributeVariantsURL();
            element.src = modelUrl;
            await waitForEvent(element, 'load');
            await rafPasses();
          });

          teardown(() => {
            URL.revokeObjectURL(modelUrl);
          });

          test(
              'preserves normal scale across differing primitive attributes',
              async () => {
                const meshes = getGLTFRoot(element[$scene]).children as Mesh[];
                const [plainMesh, coloredMesh, flatMesh, tangentMesh] = meshes;
                const initialMaterials = meshes.map((mesh) => mesh.material);

                expect(
                    (plainMesh.material as MeshPhysicalMaterial).normalScale.y)
                    .to.be.eq(-1);
                expect((plainMesh.material as MeshPhysicalMaterial)
                           .clearcoatNormalScale.y)
                    .to.be.eq(-1);
                expect((coloredMesh.material as MeshStandardMaterial)
                           .vertexColors)
                    .to.be.true;
                expect((flatMesh.material as MeshStandardMaterial).flatShading)
                    .to.be.true;
                expect((tangentMesh.material as MeshStandardMaterial)
                           .normalScale.y)
                    .to.be.eq(1);

                // 'Swap' moves 'plain' (no tangents, no color, smooth) onto the
                // colored, flat, and tangent primitives, and moves 'colored'
                // onto the plain primitive.
                element.variantName = 'Swap';
                await waitForEvent(element, 'variant-applied');

                const plainOnColored =
                    coloredMesh.material as MeshPhysicalMaterial;
                expect(plainOnColored.name).to.be.eq('plain');
                expect(plainOnColored.vertexColors).to.be.true;
                expect(plainOnColored.flatShading).to.be.false;
                expect(plainOnColored.normalScale.y).to.be.eq(-1);
                expect(plainOnColored.clearcoatNormalScale.y).to.be.eq(-1);

                const coloredOnPlain =
                    plainMesh.material as MeshStandardMaterial;
                expect(coloredOnPlain.name).to.be.eq('colored');
                expect(coloredOnPlain.vertexColors).to.be.false;
                expect(coloredOnPlain.flatShading).to.be.false;
                expect(coloredOnPlain.normalScale.y).to.be.eq(-1);

                const plainOnFlat = flatMesh.material as MeshPhysicalMaterial;
                expect(plainOnFlat.name).to.be.eq('plain');
                expect(plainOnFlat.vertexColors).to.be.false;
                expect(plainOnFlat.flatShading).to.be.true;
                expect(plainOnFlat.normalScale.y).to.be.eq(-1);
                expect(plainOnFlat.clearcoatNormalScale.y).to.be.eq(-1);

                const plainOnTangent =
                    tangentMesh.material as MeshPhysicalMaterial;
                expect(plainOnTangent.name).to.be.eq('plain');
                expect(plainOnTangent.vertexColors).to.be.false;
                expect(plainOnTangent.flatShading).to.be.false;
                expect(plainOnTangent.normalScale.y).to.be.eq(1);
                expect(plainOnTangent.clearcoatNormalScale.y).to.be.eq(1);

                // 'SwapTangent' moves 'tangent' (explicit tangents) onto the
                // plain primitive (no tangents).
                element.variantName = 'SwapTangent';
                await waitForEvent(element, 'variant-applied');

                const tangentOnPlain =
                    plainMesh.material as MeshStandardMaterial;
                expect(tangentOnPlain.name).to.be.eq('tangent');
                expect(tangentOnPlain.normalScale.y).to.be.eq(-1);

                // 'SwapFlat' moves 'flat' (flatShading) onto the plain
                // primitive (smooth normals).
                element.variantName = 'SwapFlat';
                await waitForEvent(element, 'variant-applied');

                const flatOnPlain = plainMesh.material as MeshStandardMaterial;
                expect(flatOnPlain.name).to.be.eq('flat');
                expect(flatOnPlain.flatShading).to.be.false;
                expect(flatOnPlain.normalScale.y).to.be.eq(-1);

                // 'Lazy' applies an initially unloaded material across plain,
                // colored, and tangent primitives.
                element.variantName = 'Lazy';
                await waitForEvent(element, 'variant-applied');

                const lazyOnPlain = plainMesh.material as MeshPhysicalMaterial;
                expect(lazyOnPlain.name).to.be.eq('lazy');
                expect(lazyOnPlain.vertexColors).to.be.false;
                expect(lazyOnPlain.normalScale.y).to.be.eq(-1);
                expect(lazyOnPlain.clearcoatNormalScale.y).to.be.eq(-1);

                const lazyOnColored =
                    coloredMesh.material as MeshPhysicalMaterial;
                expect(lazyOnColored.name).to.be.eq('lazy');
                expect(lazyOnColored.vertexColors).to.be.true;
                expect(lazyOnColored.normalScale.y).to.be.eq(-1);
                expect(lazyOnColored.clearcoatNormalScale.y).to.be.eq(-1);

                const lazyOnTangent =
                    tangentMesh.material as MeshPhysicalMaterial;
                expect(lazyOnTangent.name).to.be.eq('lazy');
                expect(lazyOnTangent.vertexColors).to.be.false;
                expect(lazyOnTangent.normalScale.y).to.be.eq(1);
                expect(lazyOnTangent.clearcoatNormalScale.y).to.be.eq(1);

                // Scene-graph edits propagate to every derived instance.
                element.model!.getMaterialByName('lazy')!.pbrMetallicRoughness
                    .setBaseColorFactor([0.25, 0.5, 0.75, 1]);
                expect(lazyOnPlain.color)
                    .to.include({r: 0.25, g: 0.5, b: 0.75});
                expect(lazyOnColored.color)
                    .to.include({r: 0.25, g: 0.5, b: 0.75});
                expect(lazyOnTangent.color)
                    .to.include({r: 0.25, g: 0.5, b: 0.75});

                // Reverting to null restores the initial materials unchanged.
                element.variantName = null;
                await waitForEvent(element, 'variant-applied');
                expect(meshes.map((mesh) => mesh.material))
                    .to.have.ordered.members(initialMaterials);
              });
        });

    suite(
        'with a loaded model containing a mesh with multiple primitives',
        () => {
          setup(async () => {
            element.src = MESH_PRIMITIVES_GLB_PATH;

            await waitForEvent(element, 'load');
            await rafPasses();
          });

          test('has variants', () => {
            const gltfRoot = getGLTFRoot(element[$scene]);

            expect(element[$scene].currentGLTF!.userData.variants.length)
                .to.be.eq(2);
            expect(
                gltfRoot.children[0].children[0].userData.variantMaterials.size)
                .to.be.eq(2);
            expect(
                gltfRoot.children[0].children[1].userData.variantMaterials.size)
                .to.be.eq(2);
            expect(
                gltfRoot.children[0].children[2].userData.variantMaterials.size)
                .to.be.eq(2);
          });

          test(
              `Setting variantName to null results in primitive
           reverting to default/initial material`,
              async () => {
                let primitiveNode: PrimitiveNode|null = null
                // Finds the first primitive with material 0 assigned.
                for (const primitive of element.model![$primitivesList]) {
                  if (primitive.variantInfo != null &&
                      primitive.initialMaterialIdx === 0) {
                    primitiveNode = primitive;
                    break;
                  }
                }

                expect(primitiveNode).to.not.be.null;

                // Switches to a new variant.
                element.variantName = 'Inverse';
                await waitForEvent(element, 'variant-applied');
                expect(
                    (primitiveNode!.mesh.material as MeshStandardMaterial).name)
                    .equal('STEEL RED X');

                // Switches to null variant.
                element.variantName = null;
                await waitForEvent(element, 'variant-applied');
                expect(
                    (primitiveNode!.mesh.material as MeshStandardMaterial).name)
                    .equal('STEEL METALLIC');
              });

          test('exports and re-imports the model with variants', async () => {
            const exported = await element.exportScene({binary: true});
            const url = URL.createObjectURL(exported);
            element.src = url;
            await waitForEvent(element, 'load');
            await rafPasses();

            expect(element[$scene].currentGLTF!.userData.variants.length)
                .to.be.eq(2);

            const gltfRoot = getGLTFRoot(element[$scene], true);
            expect(
                gltfRoot.children[0].children[0].userData.variantMaterials.size)
                .to.be.eq(2);
            expect(
                gltfRoot.children[0].children[1].userData.variantMaterials.size)
                .to.be.eq(2);
            expect(
                gltfRoot.children[0].children[2].userData.variantMaterials.size)
                .to.be.eq(2);
          });
        });

    test.skip(
        'When loading a new JPEG texture from an ObjectURL, the GLB does not export PNG',
        async () => {
          element.src = CUBE_GLB_PATH;
          await waitForEvent(element, 'load');
          await rafPasses();

          const url = assetPath(
              'models/glTF-Sample-Assets/Models/DamagedHelmet/glTF/Default_albedo.jpg');
          const blob = await fetch(url).then(r => r.blob());
          const objectUrl = URL.createObjectURL(blob);
          const texture = await element.createTexture(objectUrl, 'image/jpeg');

          element.model!.materials[0]
              .pbrMetallicRoughness.baseColorTexture.setTexture(texture);

          const exported = await element.exportScene({binary: true});
          expect(exported).to.be.not.undefined;
          // The JPEG is ~1 Mb and the equivalent PNG is about ~6 Mb, so this
          // just checks we saved an image and it wasn't too big.
          expect(exported.size).to.be.greaterThan(0.5e6);
          expect(exported.size).to.be.lessThan(1.5e6);
        });
  });

  suite('with a loaded scene graph', () => {
    let material: MeshStandardMaterial;

    setup(async () => {
      element.src = ASTRONAUT_GLB_PATH;

      await waitForEvent(element, 'load');

      material =
          (element[$scene].model!.children[0].children[0] as Mesh).material as
          MeshStandardMaterial;
    });

    test('allows the scene graph to be manipulated', async () => {
      await element.model!.materials[0].pbrMetallicRoughness.setBaseColorFactor(
          [1, 0, 0, 1]);

      expect(material.color).to.include({r: 1, g: 0, b: 0});

      const color =
          element.model!.materials[0].pbrMetallicRoughness.baseColorFactor;

      expect(color).to.be.eql([1, 0, 0, 1]);
    });

    suite('when the model changes', () => {
      test('updates when the model changes', async () => {
        const color =
            element.model!.materials[0].pbrMetallicRoughness.baseColorFactor;

        expect(color).to.be.eql([0.5, 0.5, 0.5, 1]);

        element.src = HORSE_GLB_PATH;

        await waitForEvent(element, 'load');

        const nextColor =
            element.model!.materials[0].pbrMetallicRoughness.baseColorFactor;

        expect(nextColor).to.be.eql([1, 1, 1, 1]);
      });

      test('allows the scene graph to be manipulated', async () => {
        element.src = HORSE_GLB_PATH;

        await waitForEvent(element, 'load');

        await element.model!.materials[0]
            .pbrMetallicRoughness.setBaseColorFactor([1, 0, 0, 1]);

        const color =
            element.model!.materials[0].pbrMetallicRoughness.baseColorFactor;

        expect(color).to.be.eql([1, 0, 0, 1]);

        const newMaterial =
            (element[$scene].model!.children[0] as Mesh).material as
            MeshStandardMaterial;

        expect(newMaterial.color).to.include({r: 1, g: 0, b: 0});
      });
    });

    suite('Scene-graph gltf-to-three mappings', () => {
      test('has a mapping for each primitive mesh', async () => {
        element.src = RIGGEDFIGURE_GLB_PATH;

        await waitForEvent(element, 'load');

        const gltf = (element as any)[$currentGLTF] as ModelViewerGLTFInstance;

        for (const primitive of element.model![$primitivesList]) {
          expect(gltf.correlatedSceneGraph.threeObjectMap.get(primitive.mesh))
              .to.be.ok;
        }
      });
    });
  });
});
