import { Countdown } from "../shared/countdown.tsx";

/** Distinguish the invitation from the comparison shared after a request. */
export function PairingCode(props: { code: string; seconds: number; reviewing?: boolean }) {
  return (
    <div class="sync-code-panel">
      <span>
        {props.reviewing
          ? "Porównaj kod na obu urządzeniach"
          : "Kod do wpisania na drugim urządzeniu"}
      </span>
      <strong class="sync-pin" data-testid={props.reviewing ? "sync-comparison" : "sync-pin"}>
        {props.code}
      </strong>
      <Countdown seconds={props.seconds} label="Ważny jeszcze" testId="sync-pin-time" />
    </div>
  );
}
