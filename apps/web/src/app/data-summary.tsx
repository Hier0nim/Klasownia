import type { JSX } from "@solidjs/web";
import { Icon } from "../ui/icon.tsx";

/** A decision's subject and consequence, using the same visual language as the data rows. */
export function DataSummary(props: {
  icon: Parameters<typeof Icon>[0]["name"];
  title: string;
  children: JSX.Element;
  warning?: boolean;
}) {
  return (
    <div class="data-summary" data-caution={props.warning ? "" : undefined}>
      <span class="data-mark">
        <Icon name={props.icon} />
      </span>
      <div>
        <strong>{props.title}</strong>
        <p>{props.children}</p>
      </div>
    </div>
  );
}
