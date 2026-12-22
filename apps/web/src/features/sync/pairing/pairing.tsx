import { createSignal, onCleanup } from "solid-js";
import * as v from "valibot";
import qrcode from "qrcode-generator";
import { Button } from "../../../ui/controls.tsx";
import { Icon } from "../../../ui/icon.tsx";
import type { DataFlow } from "../../../app/data-dialog.tsx";
import { DataSummary } from "../../../app/data-summary.tsx";
import { Countdown, type createClock, rememberLimit } from "../shared/countdown.tsx";
import { retryDeadline } from "../shared/deadlines.ts";
import { DataRow } from "../shared/data-row.tsx";
import { DeviceName } from "../account/devices.tsx";
import { ApiError, devices, exclusive, head, post } from "../transport/http.ts";
import { invitationUrl } from "./invitation.ts";
import { PairingCode } from "./pairing-code.tsx";
import { uuid, type Enrollment } from "../transport/http.ts";
import { Scanner } from "./scanner.tsx";

const digits = v.pipe(v.string(), v.regex(/^\d{6}$/));
const waiting = v.object({ readyToCompare: v.boolean() });
const expiresAt = v.pipe(
  v.string(),
  v.check((value) => Number.isFinite(Date.parse(value))),
);
const invitation = v.object({
  invitationId: uuid,
  code: digits,
  expiresAt,
  createsWorkspace: v.boolean(),
});
const request = v.object({
  requestId: uuid,
  comparisonCode: digits,
  expiresAt,
  deviceName: v.nullish(v.string()),
});
type Cancellation = { invitationId: string } | { requestId: string };
function qrImage(id: string) {
  const qr = qrcode(0, "M");
  qr.addData(invitationUrl(id, location.href));
  qr.make();
  return qr.createDataURL(6, 24);
}
// Only an already approved request can complete during the server's 15-second grace period.
const completionGrace = 15_000;
const expiredMessage = "Kod wygasł. Potrzebny jest nowy kod.";
function suggestedName() {
  if (!matchMedia("(pointer: coarse)").matches) return "Komputer";
  return Math.min(screen.width, screen.height) < 600 ? "Telefon" : "Tablet";
}
const route = (action: string) => `auth/pairing/${action}`;

/** Only an open invitation or a submitted request has a polling lifetime. */
export function Pairing(props: {
  scope?: Enrollment;
  canManage: boolean;
  flow: DataFlow;
  clock: ReturnType<typeof createClock>;
  run: (work: () => Promise<void>) => Promise<void>;
  join: (owner: boolean) => Promise<void>;
}) {
  const { flow, clock, run, scope: enrolled } = props;
  const { page, busy, active } = flow;
  const cooldown = (action: string) => clock.cooldown(route(action));
  const [qr, setQr] = createSignal("");
  const [deadline, setDeadline] = createSignal(0);
  const remaining = () => clock.remaining(deadline());
  let origin: v.InferOutput<typeof invitation> | undefined;
  let peer: v.InferOutput<typeof request> | undefined;
  let cancel: Cancellation | undefined;
  let pollTimer: number | undefined;
  let nextPoll = 0;
  let end = 0;
  let expiryTimer: number | undefined;
  function clear() {
    clearTimeout(pollTimer);
    clearTimeout(expiryTimer);
    cancel = undefined;
    origin = undefined;
    peer = undefined;
  }
  function finish(message: string) {
    clear();
    if (!active()) return;
    setQr("");
    flow.go("home");
    flow.notify("sync", message);
  }
  // Closing a visit can race the start/join response. Cancel only that visit's ID.
  function abandon() {
    const body = cancel;
    clear();
    if (body)
      void exclusive(enrolled, () => post(route("cancel"), JSON.stringify(body))).catch(() => {});
  }
  // A completion can issue the session cookie while the dialog is being closed.
  // Wait for that response before deciding whether the request is still cancellable.
  let completing = false;
  const checks = new AbortController();
  onCleanup(() => {
    checks.abort();
    clearTimeout(pollTimer);
    clearTimeout(expiryTimer);
    if (!completing) abandon();
  });
  function track(body: Cancellation, at: string) {
    cancel = body;
    if (!active()) {
      abandon();
      return false;
    }
    const expires = Date.parse(at);
    end = expires + ("requestId" in body ? completionGrace : 0);
    setDeadline(expires);
    scheduleExpiry();
    return true;
  }
  function scheduleExpiry() {
    clearTimeout(expiryTimer);
    expiryTimer = window.setTimeout(
      () => {
        if (!flow.locked() && !completing) finish(expiredMessage);
      },
      Math.max(0, end - Date.now()),
    );
  }
  function review(result: v.InferOutput<typeof request>) {
    peer = result;
    end = Math.min(end, Date.parse(result.expiresAt));
    if (!live()) return finish(expiredMessage);
    setDeadline(end);
    scheduleExpiry();
    flow.go("review");
  }
  function live() {
    return active() && !!cancel && Date.now() < end;
  }
  async function send(action: string, body: object, guard = active) {
    return post(route(action), JSON.stringify(body), guard);
  }
  async function checkOrigin() {
    if (
      enrolled &&
      !(await devices(checks.signal)).some(
        (item) => item.isCurrent && item.id === enrolled?.deviceId,
      )
    )
      throw new Error("Different session");
  }
  async function start(scanned?: string) {
    await checkOrigin();
    const result = v.parse(invitation, await (await send("start", {})).json());
    origin = result;
    if (!track({ invitationId: result.invitationId }, result.expiresAt)) return;
    if (result.createsWorkspace === Boolean(enrolled)) {
      abandon();
      throw new ApiError(409, undefined, route("start"));
    }
    flow.go("pin");
    if (scanned) return scan(scanned);
    schedule();
  }
  async function scan(requestId: string) {
    if (!origin || !live() || cooldown("scan")) return;
    clearTimeout(pollTimer);
    try {
      await checkOrigin();
      const response = await send("scan", { invitationId: origin.invitationId, requestId }, live);
      const result = v.parse(request, await response.json());
      if (!live()) return;
      if (result.requestId !== requestId) throw new Error("Different request");
      review(result);
    } catch (error) {
      if (live()) schedule();
      throw error;
    }
  }
  /** A replacement may be issued only after the previous invitation is unusable. */
  async function withdraw(next: "home" | "pin" | "code") {
    if (!cancel || !live() || cooldown("cancel") || (next === "pin" && cooldown("start"))) return;
    clearTimeout(pollTimer);
    flow.setBusy(true, true);
    try {
      await send("cancel", cancel, live);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) {
        if (!live()) return finish(expiredMessage);
        schedule(nextPoll);
        throw error;
      }
    }
    if (next === "code") {
      clear();
      setQr("");
      flow.go("code");
      return;
    }
    finish(next === "home" ? "Anulowano prośbę o połączenie." : "");
    if (next === "pin" && active()) {
      flow.setBusy(true);
      await start();
    }
  }
  async function join(deviceName: string, code?: string) {
    const response =
      code === undefined
        ? await send("qr", { deviceName })
        : await send("join", { code, deviceName });
    const result = v.parse(request, await response.json());
    peer = result;
    if (!track({ requestId: result.requestId }, result.expiresAt)) return;
    if (code === undefined) setQr(qrImage(result.requestId));
    flow.go(code === undefined ? "qr" : "comparing");
    schedule();
  }
  async function showQr(name: string) {
    if (cooldown("qr")) return flow.go("code");
    try {
      await join(name);
    } catch (error) {
      if (active() && !cancel) flow.go("code");
      throw error;
    }
  }
  const pollAction = () => (page() === "pin" ? "pending" : "complete");
  function schedule(at = Date.now() + 5000) {
    if (!active() || !cancel) return;
    clearTimeout(pollTimer);
    nextPoll = Math.max(at, Date.now() + cooldown(pollAction()) * 1000);
    if (nextPoll >= end) return;
    pollTimer = window.setTimeout(() => void run(poll), Math.max(0, nextPoll - Date.now()));
  }
  async function poll() {
    if (!cancel) return;
    if (!live()) return finish(expiredMessage);
    const action = pollAction();
    const finalCheck = action === "complete" && Date.now() >= deadline();
    let response: Response;
    try {
      completing = action === "complete";
      response = await send(action, cancel, live);
    } catch (error) {
      if (!active()) {
        abandon();
        return;
      }
      if (!live()) return finish(expiredMessage);
      if (action === "complete" && !(error instanceof ApiError)) {
        // A dropped reply is not a reason to submit the grant again.
        const granted = await head().catch(() => undefined);
        if (granted) {
          clear();
          if (active()) await props.join(false);
          return;
        }
        if (!active()) {
          abandon();
          return;
        }
      }
      if (error instanceof ApiError) {
        if (error.status === 404) return finish("Połączenie odrzucono lub kod wygasł.");
        if (error.status >= 400 && error.status < 500 && error.status !== 429) {
          finish("");
          throw error;
        }
        if (error.status === 429 && error.retryAt) {
          rememberLimit(route(action), error.retryAt);
          schedule(error.retryAt);
          return;
        }
      }
      if (action === "complete" && !finalCheck && live()) schedule(deadline());
      else if (finalCheck || !live()) return finish(expiredMessage);
      throw error;
    } finally {
      completing = false;
    }
    if (response.status === 202) {
      if (!active()) {
        abandon();
        return;
      }
      if (finalCheck || !live()) return finish(expiredMessage);
      schedule(retryDeadline(response.headers.get("Retry-After")));
      if (page() === "qr" && v.parse(waiting, await response.json()).readyToCompare && live()) {
        setQr("");
        flow.go("comparing");
      }
      return;
    }
    if (action === "complete") {
      clear();
      if (active()) await props.join(false);
      return;
    }
    const result = v.parse(request, await response.json());
    if (!live()) return;
    review(result);
  }
  async function decide(accept: boolean) {
    if (!origin || !peer || !live()) return;
    const { invitationId } = origin;
    const { requestId } = peer;
    await checkOrigin();
    if (!live()) return;
    flow.setBusy(true, true);
    try {
      if (!accept) {
        await send("cancel", { invitationId }, live);
        finish("Odrzucono prośbę o połączenie.");
        return;
      }
      await send("approve", { invitationId, requestId }, live);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 404 || !remaining())
          return finish("Prośba wygasła lub została wycofana.");
      } else if (accept) {
        // A lost response may have granted access. Never revoke the other browser on unmount.
        clear();
        if (!enrolled && (await head().catch(() => undefined))) {
          await props.join(true);
          return;
        }
        flow.go("home");
      }
      throw error;
    }
    if (enrolled) finish("Zatwierdzono połączenie.");
    else {
      clear();
      await props.join(true);
    }
  }
  return (
    <>
      {props.canManage && (page() === "home" || page() === "devices") && (
        <section class="data-group">
          {page() === "home" && <h3>Synchronizacja</h3>}
          <div class="data-rows">
            <DataRow
              icon="code"
              label="Dodaj urządzenie"
              detail="Tu mam swoje dane"
              testId="sync-pair-start"
              disabled={busy()}
              cooldown={cooldown("start")}
              action={() => run(() => start())}
            />
            {!enrolled && (
              <DataRow
                icon="devices"
                label="Połącz to urządzenie"
                detail="To moje nowe urządzenie"
                testId="sync-add-device"
                disabled={busy()}
                action={() => run(() => showQr(suggestedName()))}
              />
            )}
          </div>
        </section>
      )}
      {page() === "scan" && (
        <div class="sync-steps">
          <Button
            variant="primary"
            data-testid="sync-scan-request"
            disabled={busy() || !!cooldown("start") || !!cooldown("scan")}
            onClick={() => run(() => start(flow.invitationId))}
          >
            Porównaj kody
          </Button>
        </div>
      )}
      {page() === "code" && (
        <form
          class="sync-steps"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy() || cooldown("join")) return;
            const data = new FormData(event.currentTarget);
            const deviceName = String(data.get("deviceName")).trim();
            void run(() => join(deviceName, String(data.get("code"))));
          }}
        >
          <label class="sync-label">
            6 cyfr z drugiego urządzenia
            <input
              class="kl-field sync-code-field"
              data-testid="sync-code"
              name="code"
              inputmode="numeric"
              autocomplete="off"
              required
              disabled={busy()}
              pattern="[0-9]{6}"
              maxlength={6}
            />
          </label>
          <DeviceName initial={suggestedName()} busy={busy()} />
          {!!cooldown("join") && <Countdown seconds={cooldown("join")} />}
          <Button
            variant="primary"
            type="submit"
            data-testid="sync-join"
            disabled={busy() || !!cooldown("join")}
          >
            Poproś o połączenie
          </Button>
          <Button
            variant="text"
            data-testid="sync-show-qr"
            disabled={busy() || !!cooldown("qr")}
            onClick={(event) => {
              const field = event.currentTarget.form?.elements.namedItem("deviceName");
              if (field instanceof HTMLInputElement && field.reportValidity())
                void run(() => showQr(field.value.trim()));
            }}
          >
            <Icon name="code" /> Pokaż kod QR
          </Button>
          {!!cooldown("qr") && <Countdown seconds={cooldown("qr")} />}
        </form>
      )}
      {page() === "pin" && (
        <div class="sync-steps">
          <p class="sync-hint">
            Na nowym urządzeniu: <strong>Moje dane → Połącz to urządzenie</strong>
          </p>
          {typeof navigator.mediaDevices?.getUserMedia === "function" && (
            <>
              <Scanner
                select={(id) => {
                  if (!active() || busy() || cooldown("scan")) return false;
                  void run(() => scan(id));
                  return true;
                }}
              />
              <div class="sync-divider">lub</div>
            </>
          )}
          <PairingCode code={origin!.code} seconds={remaining()} />
          {!!cooldown("scan") && <Countdown seconds={cooldown("scan")} />}
          {!!cooldown("start") && <Countdown seconds={cooldown("start")} />}
          <Button
            variant="text"
            data-testid="sync-reissue"
            disabled={busy() || !!cooldown("cancel") || !!cooldown("start") || !remaining()}
            onClick={() => run(() => withdraw("pin"))}
          >
            <Icon name="sync" /> Nowy kod
          </Button>
        </div>
      )}
      {(page() === "review" || page() === "comparing" || page() === "qr") && (
        <div class="sync-steps">
          {!remaining() ? (
            <p role="status">Kończymy łączenie…</p>
          ) : page() === "qr" ? (
            <div class="sync-qr-view">
              <img
                class="sync-qr"
                data-testid="sync-qr"
                alt="Kod QR do zeskanowania na pierwszym urządzeniu"
                src={qr()}
              />
              <Countdown seconds={remaining()} label="Ważny jeszcze" testId="sync-pin-time" />
              <p class="sync-hint">
                Na drugim urządzeniu: <strong>Moje dane → Dodaj urządzenie</strong>
              </p>
            </div>
          ) : (
            <PairingCode reviewing code={peer!.comparisonCode} seconds={remaining()} />
          )}
          {page() === "review" ? (
            <>
              <DataSummary icon="devices" title={peer!.deviceName || "Nowe urządzenie"}>
                To urządzenie uzyska pełny dostęp do wspólnych danych.
              </DataSummary>
              {!!cooldown("approve") && <Countdown seconds={cooldown("approve")} />}
              {!!cooldown("cancel") && <Countdown seconds={cooldown("cancel")} />}
              <div class="data-pair">
                <Button
                  data-testid="sync-reject"
                  disabled={busy() || !!cooldown("cancel") || !remaining()}
                  onClick={() => run(() => decide(false))}
                >
                  Odrzuć
                </Button>
                <Button
                  variant="primary"
                  data-testid="sync-approve"
                  disabled={busy() || !!cooldown("approve") || !remaining()}
                  onClick={() => run(() => decide(true))}
                >
                  Połącz
                </Button>
              </div>
            </>
          ) : page() === "qr" && remaining() > 0 ? (
            <Button
              data-testid="sync-use-code"
              disabled={busy() || !!cooldown("cancel")}
              onClick={() => run(() => withdraw("code"))}
            >
              Wpisz kod ręcznie
            </Button>
          ) : (
            <Button
              data-testid="sync-cancel"
              disabled={busy() || !!cooldown("cancel")}
              onClick={() => run(() => withdraw("home"))}
            >
              Anuluj
            </Button>
          )}
        </div>
      )}
      {(page() === "pin" || page() === "comparing" || page() === "qr") && (
        <>
          {!!cooldown("cancel") && <Countdown seconds={cooldown("cancel")} />}
          {!!cooldown(pollAction()) && <Countdown seconds={cooldown(pollAction())} />}
          {flow.status().text && (
            <Button disabled={busy()} onClick={() => run(poll)}>
              Spróbuj ponownie
            </Button>
          )}
        </>
      )}
    </>
  );
}
