import { createSignal } from "solid-js";
import { Button } from "../../../ui/controls.tsx";
import type { DataFlow } from "../../../app/data-dialog.tsx";
import { DataSummary } from "../../../app/data-summary.tsx";
import { DeviceName } from "./devices.tsx";
import { Countdown, type createClock, deliveryKey, rememberLimit } from "../shared/countdown.tsx";
import { ApiError, post } from "../transport/http.ts";
import { emailChallenge } from "./access.ts";

/** Keep the address and optional label only for this challenge. Linking never renames a device. */
export function Email(props: {
  flow: DataFlow;
  clock: ReturnType<typeof createClock>;
  link: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  checkSession: () => Promise<unknown>;
  linked: () => void;
  signIn: () => Promise<void>;
}) {
  const { flow, clock, run, link } = props;
  const [address, setAddress] = createSignal("");
  const [challenge, setChallenge] = createSignal<{ id: string; expires: number }>();
  let deviceName: string | undefined;
  let otp: HTMLInputElement | undefined;
  const remaining = () => clock.remaining(challenge()?.expires ?? 0);
  const deliveryDelay = () =>
    Math.max(clock.cooldown("auth/email/request"), clock.cooldown(deliveryKey(address())));
  const verifyDelay = () => clock.cooldown("auth/email/verify");
  async function begin() {
    if (link) await props.checkSession();
    if (!flow.active()) return false;
    flow.setBusy(true, true);
    return true;
  }
  async function send() {
    if (deliveryDelay() || !(await begin())) return;
    try {
      const result = await emailChallenge(address(), link);
      if (!flow.active()) return;
      if (otp) otp.value = "";
      if (challenge()) flow.notify("sync", "Wysłano nowy kod.");
      setChallenge({ id: result.id, expires: Date.parse(result.expiresUtc) });
    } catch (error) {
      if (!(
        error instanceof ApiError &&
        error.status === 429 &&
        error.code === "emailDeliveryLimited" &&
        error.retryAt
      ))
        throw error;
      rememberLimit(deliveryKey(address()), error.retryAt);
    }
  }
  async function verify(id: string, code: string) {
    if (verifyDelay() || !(await begin()) || !remaining()) return;
    try {
      await post("auth/email/verify", JSON.stringify({ id, code, deviceName }));
    } catch (error) {
      if (error instanceof ApiError && error.code === "email_in_use") {
        flow.go("collision");
        return;
      }
      if (error instanceof ApiError && error.code === "workspace_has_email" && link) {
        props.linked();
        flow.go("home");
        flow.notify(
          "sync",
          "Nie dodano tego adresu. Na innym urządzeniu potwierdzono już inny adres e-mail.",
        );
        return;
      }
      if (error instanceof ApiError && error.code === "deviceLimitExceeded") {
        setChallenge(undefined);
        flow.notify(
          "sync",
          "Osiągnięto limit urządzeń. Odłącz jedno z nich, a potem poproś o nowy kod.",
        );
        return;
      }
      throw error;
    }
    if (link) {
      props.linked();
      flow.go("home");
    } else await props.signIn();
  }
  function auto(field: HTMLInputElement) {
    if (/^\d{6}$/.test(field.value) && !flow.busy() && remaining() && !verifyDelay())
      field.form?.requestSubmit();
  }
  return (
    <form
      class="sync-steps"
      onSubmit={(event) => {
        event.preventDefault();
        if (flow.busy()) return;
        const current = challenge();
        if (!current) {
          const data = new FormData(event.currentTarget);
          if (!link) deviceName = String(data.get("deviceName")).trim() || undefined;
          void run(send);
          return;
        }
        if (!otp || !remaining() || verifyDelay()) return;
        const code = otp.value;
        otp.value = "";
        void run(() => verify(current.id, code));
      }}
    >
      {!challenge() ? (
        <>
          <label class="sync-label">
            Adres e-mail
            <input
              class="kl-field"
              name="email"
              type="email"
              maxlength={254}
              required
              autocomplete="email"
              readonly={flow.busy()}
              value={address()}
              onInput={(event) => setAddress(event.currentTarget.value)}
              data-testid="sync-email-address"
            />
          </label>
          {!link && <DeviceName initial={deviceName} busy={flow.busy()} />}
          {!!deliveryDelay() && <Countdown seconds={deliveryDelay()} />}
          <Button
            variant="primary"
            type="submit"
            data-testid="sync-email-request"
            disabled={flow.busy() || !!deliveryDelay()}
          >
            Wyślij kod
          </Button>
        </>
      ) : (
        <>
          <DataSummary icon="mail" title="Sprawdź pocztę">
            {address()}
          </DataSummary>
          <label class="sync-label">
            Kod z wiadomości
            <input
              ref={otp}
              class="kl-field sync-code-field"
              name="code"
              required
              inputmode="numeric"
              maxlength={6}
              pattern="[0-9]{6}"
              autocomplete="one-time-code"
              readonly={flow.busy() || !remaining()}
              data-testid="sync-otp"
              onInput={(event) => auto(event.currentTarget)}
              onPaste={(event) => {
                const digits = event.clipboardData?.getData("text").replace(/[\s-]/g, "");
                if (!digits || !/^\d{6}$/.test(digits) || event.currentTarget.readOnly) return;
                event.preventDefault();
                event.currentTarget.value = digits;
                auto(event.currentTarget);
              }}
            />
          </label>
          {remaining() ? (
            <Countdown seconds={remaining()} label="Kod ważny jeszcze" testId="sync-otp-time" />
          ) : (
            <p role="status" class="kl-error">
              Kod wygasł. Poproś o nowy.
            </p>
          )}
          {!!verifyDelay() && <Countdown seconds={verifyDelay()} />}
          <Button
            variant="primary"
            type="submit"
            data-testid="sync-email-verify"
            disabled={flow.busy() || !remaining() || !!verifyDelay()}
          >
            {link ? "Potwierdź adres" : "Zaloguj się"}
          </Button>
          {!!deliveryDelay() && <Countdown seconds={deliveryDelay()} label="Nowy kod za" />}
          <div class="data-pair">
            <Button
              data-testid="sync-email-again"
              disabled={flow.busy() || !!deliveryDelay()}
              onClick={() => run(send)}
            >
              Wyślij ponownie
            </Button>
            <Button
              data-testid="sync-email-change"
              disabled={flow.busy()}
              onClick={() => {
                flow.notify("sync", "");
                setChallenge(undefined);
                flow.focus();
              }}
            >
              Zmień adres
            </Button>
          </div>
        </>
      )}
    </form>
  );
}
