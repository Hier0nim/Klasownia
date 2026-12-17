import { Countdown } from "./countdown.tsx";
import { Icon } from "../../../ui/icon.tsx";

/** A single destination within the data dialog. */
export function DataRow(props: {
  icon: Parameters<typeof Icon>[0]["name"];
  label: string;
  detail?: string;
  testId: string;
  disabled: boolean;
  cooldown?: number;
  action: () => void;
}) {
  return (
    <button
      type="button"
      class="data-row kl-focus"
      data-testid={props.testId}
      disabled={props.disabled || !!props.cooldown}
      onClick={props.action}
    >
      <span class="data-mark">
        <Icon name={props.icon} />
      </span>
      <span>
        {props.label}
        {props.cooldown ? (
          <Countdown seconds={props.cooldown} testId={props.testId + "-cooldown"} />
        ) : (
          props.detail && <small>{props.detail}</small>
        )}
      </span>
      <Icon name="next" />
    </button>
  );
}
