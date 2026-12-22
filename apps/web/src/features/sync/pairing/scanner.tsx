import { createSignal, onCleanup } from "solid-js";
import { Button } from "../../../ui/controls.tsx";
import { Icon } from "../../../ui/icon.tsx";
import { invitationFromUrl } from "./invitation.ts";

interface NativeDetector {
  getSupportedFormats(): Promise<string[]>;
  new (options: { formats: string[] }): {
    detect(frame: HTMLVideoElement): Promise<{ rawValue: string }[]>;
  };
}

/** Bound the work on phones without a native QR decoder. The shell caches the lazy JS chunk. */
async function fallback() {
  const { decodeFrame } = await import("./decoder.ts");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas unavailable");
  return async (video: HTMLVideoElement) => {
    const scale = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return decodeFrame(context.getImageData(0, 0, canvas.width, canvas.height));
  };
}
async function reader() {
  const Detector = (window as Window & { BarcodeDetector?: NativeDetector }).BarcodeDetector;
  try {
    if (Detector && (await Detector.getSupportedFormats()).includes("qr_code")) {
      const native = new Detector({ formats: ["qr_code"] });
      let alternate: Awaited<ReturnType<typeof fallback>> | undefined;
      return async (video: HTMLVideoElement) => {
        if (!alternate) {
          try {
            return (await native.detect(video))[0]?.rawValue;
          } catch {
            alternate = await fallback();
          }
        }
        return alternate(video);
      };
    }
  } catch {
    /* Some engines expose the interface without a working detector. */
  }
  return fallback();
}

/** Scanning selects a pending device. Approval is a separate action. */
export function Scanner(props: { select: (id: string) => boolean }) {
  let video!: HTMLVideoElement;
  let stream: MediaStream | undefined;
  let revision = 0;
  const [active, setActive] = createSignal(false);
  const [error, setError] = createSignal("");
  function stop() {
    revision++;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    video.srcObject = null;
    setActive(false);
  }
  function hide() {
    if (document.hidden) stop();
  }
  document.addEventListener("visibilitychange", hide);
  onCleanup(() => {
    document.removeEventListener("visibilitychange", hide);
    stop();
  });
  async function scan() {
    const attempt = ++revision;
    setError("");
    setActive(true);
    try {
      const acquired = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      if (attempt !== revision) {
        acquired.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = acquired;
      video.srcObject = stream;
      await video.play();
      const detect = await reader();
      while (attempt === revision) {
        const value = await detect(video);
        if (attempt !== revision) return;
        if (value) {
          const id = invitationFromUrl(value, location.href);
          if (!id) {
            stop();
            setError("To nie jest kod do połączenia urządzeń.");
            return;
          }
          // A pending poll may briefly own the dialog. Keep reading until it releases it.
          if (props.select(id)) {
            stop();
            return;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    } catch {
      if (attempt !== revision) return;
      stop();
      setError("Aparat jest niedostępny. Wpisz sześć cyfr na drugim urządzeniu.");
    }
  }
  return (
    <>
      <video ref={video} hidden={!active()} muted playsinline class="sync-qr" />
      <Button
        variant={active() ? "text" : "primary"}
        data-testid="sync-scan"
        onClick={() => (active() ? stop() : void scan())}
      >
        <Icon name="code" />
        {active() ? "Zatrzymaj aparat" : "Zeskanuj kod QR"}
      </Button>
      {error() && (
        <p role="status" class="kl-error">
          {error()}
        </p>
      )}
    </>
  );
}
