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

import {$scene, $tick} from '../../model-viewer-base.js';
import {ModelViewerElement} from '../../model-viewer.js';
import {timePasses, waitForEvent} from '../../utilities.js';
import {assetPath} from '../helpers.js';

const TOLERANCE_SEC = 0.1;
const NON_ANIMATED_GLB_PATH = assetPath('models/Astronaut.glb');
const ANIMATED_GLB_PATH = assetPath('models/RobotExpressive.glb');
const ANIMATED_GLB_DUPLICATE_ANIMATION_NAMES_PATH =
    assetPath('models/DuplicateAnimationNames.glb');

const animationIsPlaying = (element: any, animationName?: string): boolean => {
  const currentAnimationAction =
      (element[$scene] as any).currentAnimationActions[0];

  if (currentAnimationAction != null &&
      (animationName == null ||
       currentAnimationAction.getClip().name === animationName)) {
    return element.paused === false &&
        currentAnimationAction.enabled === true &&
        !currentAnimationAction.paused;
  }

  return false;
};

const animationWithIndexIsPlaying = (element: any, animationIndex = 0):
    boolean => {
      const currentAnimationAction =
          (element[$scene] as any).currentAnimationActions[0];
      const _currentGLTF = (element[$scene] as any)._currentGLTFs[0];

      if (currentAnimationAction != null && animationIndex >= 0 &&
          animationIndex < _currentGLTF.animations.length &&
          currentAnimationAction.getClip() ===
              _currentGLTF.animations[animationIndex]) {
        return element.paused === false &&
            currentAnimationAction.enabled === true &&
            !currentAnimationAction.paused;
      }

      return false;
    }

suite('Animation', () => {
  suite('a model with animations', () => {
    let element: ModelViewerElement;

    setup(async () => {
      element = new ModelViewerElement();
      element.src = ANIMATED_GLB_PATH;
      document.body.insertBefore(element, document.body.firstChild);

      await waitForEvent(element, 'poster-dismissed');
    });

    teardown(() => {
      document.body.removeChild(element);
    });

    test('remains in a paused state', () => {
      expect(element.paused).to.be.true;
    });

    test('dispatches "finished" when a repetition-limited animation completes',
        async () => {
          element.play({repetitions: 1, pingpong: false});
          await element.updateComplete;

          const finished = waitForEvent(element, 'finished');
          // Jump near the end so the LoopOnce action completes quickly (the
          // default clip is longer than the test timeout).
          element.currentTime = Math.max(element.duration - 0.05, 0);
          await timePasses(500);
          await finished;
        });

    // Regression test: setting `animationName` schedules an async reactive
    // update whose updated() re-triggers playback. It used to do so with the
    // default (infinite-loop) options, clobbering a `play({repetitions: 1})`
    // issued in the same tick, so the animation looped forever and never
    // emitted 'finished'.
    test('dispatches "finished" when animationName is set then played once',
        async () => {
          const target = element.availableAnimations.find(
                             (name) => name !== element.animationName) ??
              element.availableAnimations[0];

          element.animationName = target;
          // Restart from the first frame, mirroring how a one-time animation is
          // typically (re)played after a previous one finished and clamped.
          element.currentTime = 0;
          element.play({repetitions: 1, pingpong: false});

          // Flush the animationName update, where the clobber used to happen.
          await element.updateComplete;

          const finished = waitForEvent(element, 'finished');
          // Jump near the end so the LoopOnce action completes quickly.
          element.currentTime = Math.max(element.duration - 0.05, 0);
          await timePasses(500);
          await finished;
        });

    suite('when play is invoked with no options', () => {
      setup(async () => {
        const animationsPlay = waitForEvent(element, 'play');
        element.play();
        await animationsPlay;
      });

      test('animations play', async () => {
        expect(animationIsPlaying(element)).to.be.true;
      });

      test('has a duration greater than 0', () => {
        expect(element.duration).to.be.greaterThan(0);
      });

      suite('when pause is invoked after a delay', () => {
        const delaySeconds = 0.2;
        setup(async () => {
          await timePasses(1000 * delaySeconds);
          const animationsPause = waitForEvent(element, 'pause');
          element.pause();
          await animationsPause;
        });

        test('animations pause', () => {
          expect(animationIsPlaying(element)).to.be.false;
        });

        test.skip('has a current time close to the delay', () => {
          expect(element.currentTime)
              .to.be.closeTo(delaySeconds, TOLERANCE_SEC);
        });

        test('changing currentTime triggers render', () => {
          element.currentTime = 5;
          expect(element[$scene].shouldRender()).to.be.true;
        });

        suite('when play is invoked again', () => {
          setup(async () => {
            const animationsPlay = waitForEvent(element, 'play');
            element.play();
            await animationsPlay;
          });

          test('animations play', () => {
            expect(animationIsPlaying(element)).to.be.true;
          });

          test('has a duration greater than 0', () => {
            expect(element.duration).to.be.greaterThan(0);
          });

          test.skip('has a current time close to the delay', () => {
            expect(element.currentTime)
                .to.be.closeTo(delaySeconds, TOLERANCE_SEC);
          });
        })
      });
    });

    suite('when play is invoked with options', () => {
      setup(async () => {
        element.animationName = 'Punch';
        await element.updateComplete;
        const animationsPlay = waitForEvent(element, 'play');
        element.play({repetitions: 2, pingpong: true});
        await animationsPlay;
      });

      test('can replay a completed ping-pong animation', () => {
        const scene = element[$scene];
        const duration = element.duration;
        expect(duration).to.be.greaterThan(0);
        scene.updateAnimation(duration * 1.2);
        scene.updateAnimation(duration * 0.9);
        expect(animationIsPlaying(element)).to.be.false;
        expect(element.currentTime).to.equal(0);

        element.play({repetitions: 2, pingpong: true});
        scene.updateAnimation(duration * 0.25);
        expect(element.currentTime).to.be.closeTo(duration * 0.25, 0.000001);
        scene.updateAnimation(duration);
        expect(element.currentTime).to.be.closeTo(duration * 0.75, 0.000001);
        scene.updateAnimation(duration);
        expect(animationIsPlaying(element)).to.be.false;
        expect(element.currentTime).to.equal(0);
      });

      test(
          'can replay a completed finite repeat animation for all repetitions',
          () => {
            const scene = element[$scene];
            const duration = element.duration;
            expect(duration).to.be.greaterThan(0);

            element.play({repetitions: 2, pingpong: false});
            scene.updateAnimation(duration * 1.2);
            scene.updateAnimation(duration * 0.9);
            expect(animationIsPlaying(element)).to.be.false;
            expect(element.currentTime).to.be.closeTo(duration, 0.000001);

            let loops = 0;
            const onLoop = () => loops++;
            element.addEventListener('loop', onLoop);
            try {
              element.play({repetitions: 2, pingpong: false});
              scene.updateAnimation(duration * 1.2);
              expect(animationIsPlaying(element)).to.be.true;
              expect(loops).to.equal(1);
              expect(element.currentTime)
                  .to.be.closeTo(duration * 0.2, 0.000001);
              scene.updateAnimation(duration * 0.9);
              expect(animationIsPlaying(element)).to.be.false;
            } finally {
              element.removeEventListener('loop', onLoop);
            }
          });

      test('can replay a completed reverse ping-pong animation', () => {
        const scene = element[$scene];
        const duration = element.duration;
        expect(duration).to.be.greaterThan(0);

        element.timeScale = -1;
        try {
          element.play({repetitions: 2, pingpong: true});
          scene.updateAnimation(duration * 0.25);
          scene.updateAnimation(duration);
          scene.updateAnimation(duration);
          expect(animationIsPlaying(element)).to.be.false;

          // Replay in reverse.
          element.play({repetitions: 2, pingpong: true});
          scene.updateAnimation(duration * 0.25);
          expect(animationIsPlaying(element)).to.be.true;
          expect(element.currentTime).to.be.closeTo(duration * 0.75, 0.000001);
          scene.updateAnimation(duration);
          expect(animationIsPlaying(element)).to.be.true;
          scene.updateAnimation(duration);
          expect(animationIsPlaying(element)).to.be.false;

          // Replay forward after a reverse completion.
          element.timeScale = 1;
          element.play({repetitions: 2, pingpong: true});
          scene.updateAnimation(duration * 0.25);
          expect(animationIsPlaying(element)).to.be.true;
          expect(element.currentTime).to.be.closeTo(duration * 0.25, 0.000001);
          scene.updateAnimation(duration);
          expect(animationIsPlaying(element)).to.be.true;
          expect(element.currentTime).to.be.closeTo(duration * 0.75, 0.000001);
          scene.updateAnimation(duration);
          expect(animationIsPlaying(element)).to.be.false;
        } finally {
          element.timeScale = 1;
        }
      });

      test(
          'reverses a completed one-shot animation when timeScale is negative',
          () => {
            const scene = element[$scene];
            const duration = element.duration;
            expect(duration).to.be.greaterThan(0);

            element.play({repetitions: 1, pingpong: false});
            scene.updateAnimation(duration * 1.1);
            expect(animationIsPlaying(element)).to.be.false;
            expect(element.currentTime).to.be.closeTo(duration, 0.000001);

            element.timeScale = -1;
            try {
              element.play({repetitions: 1, pingpong: false});
              scene.updateAnimation(duration * 0.25);
              expect(animationIsPlaying(element)).to.be.true;
              expect(element.currentTime)
                  .to.be.closeTo(duration * 0.75, 0.000001);
              scene.updateAnimation(duration);
              expect(animationIsPlaying(element)).to.be.false;
              expect(element.currentTime).to.equal(0);
            } finally {
              element.timeScale = 1;
            }
          });

      test(
          'can replay a completed ping-pong animation after seeking currentTime',
          () => {
            const scene = element[$scene];
            const duration = element.duration;
            expect(duration).to.be.greaterThan(0);

            scene.updateAnimation(duration * 1.2);
            scene.updateAnimation(duration * 0.9);
            expect(animationIsPlaying(element)).to.be.false;

            element.currentTime = duration * 0.25;
            element.play({repetitions: 2, pingpong: true});
            scene.updateAnimation(duration * 0.25);
            expect(element.currentTime)
                .to.be.closeTo(duration * 0.25, 0.000001);
            scene.updateAnimation(duration);
            expect(element.currentTime)
                .to.be.closeTo(duration * 0.75, 0.000001);
            scene.updateAnimation(duration);
            expect(animationIsPlaying(element)).to.be.false;
            expect(element.currentTime).to.equal(0);
          });

      test.skip('plays forward, backward, and stops', async () => {
        await timePasses(element.duration * 0.8 * 1000);
        expect(animationIsPlaying(element), 'failed to start playing!')
            .to.be.true;
        const t = element.currentTime;

        await timePasses(element.duration * 1.0 * 1000);
        expect(animationIsPlaying(element), 'not playing after 1.8 * duration!')
            .to.be.true;
        expect(element.currentTime, 'not playing backwards!').to.be.lessThan(t);

        await timePasses(element.duration * 0.4 * 1000);
        expect(animationIsPlaying(element), 'failed to stop playing!')
            .to.be.false;
        expect(element.currentTime, 'did not return to beginning of animation!')
            .to.be.equal(0);
      });
    });

    suite('when appendAnimation is invoked', () => {
      setup(async () => {
        const appendEvent = waitForEvent(element, 'append-animation');
        element.appendAnimation('Punch', {weight: 1.0});
        await appendEvent;
      });

      test('unpauses the model', () => {
        expect(element.paused).to.be.false;
      });

      test('adds the animation to appendedAnimations', () => {
        expect(element.appendedAnimations).to.include('Punch');
      });

      suite('when the model changes', () => {
        setup(async () => {
          const load = waitForEvent(element, 'load');
          element.src = NON_ANIMATED_GLB_PATH;
          await load;
        });

        test('clears appendedAnimations', () => {
          expect(element.appendedAnimations).to.be.empty;
        });
      });
    });

    suite('when a finished appended animation is appended again', () => {
      const name = 'Wave';

      // Appends the animation and advances the mixer in fixed steps until it
      // finishes, so slow CI frames cannot cross multiple loop boundaries in a
      // single tick and drop 'loop' events.
      const playToEnd = (
          options: Parameters<ModelViewerElement['appendAnimation']>[1]) => {
        let finished = false;
        const onFinished = () => {
          finished = true;
        };
        element.addEventListener('finished', onFinished, {once: true});
        element.appendAnimation(name, options);

        const step = 0.1;
        const maxSteps = 200;
        for (let i = 0; i < maxSteps && !finished; i++) {
          element[$scene].updateAnimation(step);
        }
        element.removeEventListener('finished', onFinished);

        expect(finished, 'animation did not finish').to.be.true;
      };

      test('plays all repetitions after a reverse run', () => {
        playToEnd({repetitions: 2, timeScale: -1});

        let loops = 0;
        const onLoop = () => loops++;
        element.addEventListener('loop', onLoop);
        playToEnd({repetitions: 2, timeScale: 1});
        element.removeEventListener('loop', onLoop);

        expect(loops, 'the second repetition was skipped').to.be.equal(1);
      });

      test('uses the new repetitions', () => {
        playToEnd({repetitions: 2, timeScale: 1});

        let loops = 0;
        const onLoop = () => loops++;
        element.addEventListener('loop', onLoop);
        playToEnd({repetitions: 3, timeScale: 1});
        element.removeEventListener('loop', onLoop);

        expect(loops, 'the previous repetitions were used').to.be.equal(2);
      });

      test('starts at the given time', () => {
        playToEnd({repetitions: 1, timeScale: 1});
        const duration =
            (element[$scene] as any).animationsByName.get(name).duration;

        let finished = false;
        const onFinished = () => finished = true;
        element.addEventListener('finished', onFinished);
        // A reverse run from the end takes the full duration (1.83s).
        element.appendAnimation(
            name, {repetitions: 1, timeScale: -1, time: duration});
        element[$scene].updateAnimation(0.3);
        element.removeEventListener('finished', onFinished);

        expect(finished, 'the reverse run started at 0').to.be.false;
      });
    });

    suite('when the animation has finished', () => {
      const playJumpToEnd = async () => {
        element.animationName = 'Jump';
        await element.updateComplete;
        element.play({repetitions: 1, pingpong: false});
        const finished = waitForEvent(element, 'finished');
        element[$scene].updateAnimation(element.duration);
        await finished;
      };

      const expectDanceToStart = async () => {
        element.animationName = 'Dance';
        await element.updateComplete;
        expect(animationIsPlaying(element, 'Dance')).to.be.true;

        const time = element.currentTime;
        element[$tick](0, 100);
        expect(element.currentTime).to.be.closeTo(time + 0.1, 1e-6);
      };

      test('starts a new animationName', async () => {
        await playJumpToEnd();
        await expectDanceToStart();
      });

      test('starts a new animationName with autoplay', async () => {
        element.autoplay = true;
        await playJumpToEnd();
        await expectDanceToStart();
      });

      test('does not start a new animationName after pause()', async () => {
        await playJumpToEnd();
        element.pause();
        element.animationName = 'Dance';
        await element.updateComplete;
        expect(element.paused).to.be.true;
      });

      test(
          'completes a crossfade that is longer than the animation',
          async () => {
            element.animationName = 'Dance';
            element.animationCrossfadeDuration = 2000;
            await element.updateComplete;
            element.play();
            await playJumpToEnd();

            const jump = (element[$scene] as any).currentAnimationActions[0];
            expect(jump.getEffectiveWeight()).to.be.lessThan(1);
            element[$tick](0, 2000);
            expect(jump.getEffectiveWeight()).to.be.equal(1);
          });
    });

    suite('when configured to autoplay', () => {
      setup(async () => {
        element.autoplay = true;
        await timePasses();
      });

      test('plays an animation', () => {
        expect(animationIsPlaying(element)).to.be.true;
      });

      test('has a duration greater than 0', () => {
        expect(element.duration).to.be.greaterThan(0);
      });

      test('plays the first animation by default', () => {
        expect(animationIsPlaying(element, element.availableAnimations[0]))
            .to.be.true;
      });

      suite('with a specified animation-name', () => {
        setup(async () => {
          element.animationName = element.availableAnimations[1];
          await timePasses();
        });

        test('plays the specified animation', () => {
          expect(animationIsPlaying(element, element.availableAnimations[1]))
              .to.be.true;
        });
      });

      suite('with an invalid animation-name', () => {
        setup(async () => {
          element.animationName = 'invalid-animation-name';
          await timePasses();
        });

        test('plays the first animation', () => {
          expect(animationIsPlaying(element, element.availableAnimations[0]))
              .to.be.true;
        });
      });

      suite('with a specified index as animation-name', () => {
        setup(async () => {
          element.animationName = '1';
          await timePasses();
        });

        test('plays the specified animation', () => {
          expect(animationWithIndexIsPlaying(element, 1)).to.be.true;
        });
      });

      suite('with an invalid index as animation-name', () => {
        setup(async () => {
          element.animationName = '-1';
          await timePasses();
        });

        test('plays the first animation', () => {
          expect(animationWithIndexIsPlaying(element, 0)).to.be.true;
        });
      });

      suite('a model with duplicate animation names', () => {
        setup(async () => {
          element.src = ANIMATED_GLB_DUPLICATE_ANIMATION_NAMES_PATH;
          await waitForEvent(element, 'load');
          element.animationName = '1';
          await timePasses();
        });

        test('plays the specified animation', () => {
          expect(animationWithIndexIsPlaying(element, 1)).to.be.true;
        });

        suite('when playing a duplicate animation by name', () => {
          setup(async () => {
            element.animationName = element.availableAnimations[1];
            await timePasses();
          });

          test(
              'fails to play the specified animation and plays the last animation with that name instead',
              () => {
                expect(animationWithIndexIsPlaying(element, 3)).to.be.true;
              });
        });
      });

      suite('a model without animations', () => {
        setup(async () => {
          element.src = NON_ANIMATED_GLB_PATH;
          await waitForEvent(element, 'load');
        });

        test('does not play an animation', () => {
          expect(animationIsPlaying(element)).to.be.false;
        });

        test('has a duration of 0', () => {
          expect(element.duration).to.be.equal(0);
        });

        suite('with a specified animation-name', () => {
          setup(async () => {
            element.animationName = element.availableAnimations[1];
            await timePasses();
          });

          test('does not play an animation', () => {
            expect(animationIsPlaying(element)).to.be.false;
          });
        });

        suite('with a specified animation by index', () => {
          setup(async () => {
            element.animationName = '1';
            await timePasses();
          });

          test('does not play an animation', () => {
            expect(animationIsPlaying(element)).to.be.false;
          });
        });
      });
    });
  });
});
