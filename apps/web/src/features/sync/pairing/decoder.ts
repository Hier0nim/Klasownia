import { binarize, Decoder, Detector, grayscale } from "@nuintun/qrcode";

/** Decode locally. A detector candidate can be a partial or damaged symbol. */
export function decodeFrame(frame: ImageData) {
  const matrix = binarize(grayscale(frame), frame.width, frame.height);
  const decoder = new Decoder();
  const candidates = new Detector().detect(matrix);
  for (let candidate = candidates.next(); !candidate.done; candidate = candidates.next(false)) {
    try {
      return decoder.decode(candidate.value.matrix).content;
    } catch {
      continue;
    }
  }
}
