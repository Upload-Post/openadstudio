import { parentPort, workerData } from 'node:worker_threads';

import { drawStage, newCanvas } from './stage.mjs';

/** Draws the frames of a sketch it is asked for (shoot.mjs drawSketch), one at a time, on a canvas of its own. */
const { stage, lines, fps } = workerData;
const canvas = newCanvas();

parentPort.on('message', (frame) => {
  const { rgb } = drawStage(stage, frame / fps, { lines, canvas });
  const copy = Uint8Array.from(rgb);
  parentPort.postMessage({ frame, rgb: copy }, [copy.buffer]);
});
