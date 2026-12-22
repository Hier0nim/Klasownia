import { createSignal, flush, For } from "solid-js";
import type { DataFlow } from "../../../app/data-dialog.tsx";
import { Button } from "../../../ui/controls.tsx";
import { Icon } from "../../../ui/icon.tsx";
import { renameDevice, revoke } from "./access.ts";
import type { devices } from "../transport/http.ts";

type Device = Awaited<ReturnType<typeof devices>>[number];

/** Shared label, independent of the browser and account names. */
export function DeviceName(props: { initial?: string | null; editing?: boolean; busy: boolean }) {
  const [name, setName] = createSignal(props.initial ?? "");
  return (
    <label class="sync-label">
      {props.editing ? "Nazwa urządzenia" : "Nazwa tego urządzenia"}
      {!props.editing && <small> (opcjonalnie)</small>}
      <input
        class="kl-field"
        name="deviceName"
        autocomplete="off"
        maxlength={48}
        readonly={props.busy}
        data-testid={props.editing ? "sync-rename-input" : "sync-device-name-input"}
        value={name()}
        placeholder={props.editing ? "Bez nazwy" : "np. Tablet w klasie"}
        onInput={(event) => {
          const field = event.currentTarget;
          setName(field.value);
          field.setCustomValidity(
            /\p{Cc}/u.test(field.value) ? "Usuń znaki sterujące z nazwy." : "",
          );
        }}
      />
    </label>
  );
}

/** Keep one inline decision open. Recheck both the caller and the named target before a write. */
export function DeviceList(props: {
  canManage: boolean;
  initial: Device[];
  flow: DataFlow;
  run: (work: () => Promise<void>) => Promise<void>;
  checkSession: () => Promise<Device[]>;
}) {
  const { flow } = props;
  const [list, setList] = createSignal(props.initial);
  const [change, setChange] = createSignal<{ id: string; kind: "name" | "remove" }>();
  const renameButtons = new Map<string, HTMLButtonElement>();
  const revokeButtons = new Map<string, HTMLButtonElement>();
  let editor!: HTMLFormElement;
  function cancel(id: string) {
    const buttons = change()?.kind === "remove" ? revokeButtons : renameButtons;
    setChange(undefined);
    flush();
    buttons.get(id)?.focus();
  }
  function select(device: Device, kind: "name" | "remove") {
    flow.notify("sync", "");
    setChange({ id: device.id, kind });
    flush();
    if (kind === "name") {
      const input = editor.querySelector("input");
      input?.focus();
      input?.select();
    } else editor.querySelector("button")?.focus();
  }
  async function apply(device: Device, name?: string) {
    if (flow.busy() || change()?.id !== device.id || (name === undefined && device.isCurrent))
      return;
    await props.run(async () => {
      const all = await props.checkSession();
      if (!flow.active()) return;
      const target = all.find((item) => item.id === device.id);
      if (!target || target.isCurrent !== device.isCurrent || target.name !== device.name) {
        setList(all);
        setChange(undefined);
        flow.notify("sync", "Lista urządzeń się zmieniła. Sprawdź ją ponownie.");
        return;
      }
      flow.setBusy(true, true);
      if (name === undefined) await revoke(device.id);
      else await renameDevice(device.id, name);
      if (!flow.active()) return;
      setList(await props.checkSession());
      setChange(undefined);
    });
    if (!flow.active() || change() || flow.status().text) return;
    flow.notify("sync", name === undefined ? "Odłączono urządzenie." : "Zapisano nazwę.");
    if (name === undefined) flow.focus();
    else renameButtons.get(device.id)?.focus();
  }
  return (
    <div class="data-rows sync-devices">
      <For each={[...list()].sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent))}>
        {(device) => {
          const selected = () => change()?.id === device.id;
          const removing = () => selected() && change()?.kind === "remove";
          return (
            <section class="sync-device" data-testid="sync-device">
              <div class="sync-device-info">
                <span class="data-mark">
                  <Icon name="devices" />
                </span>
                <div>
                  <strong data-testid="sync-device-name">{device.name ?? "Bez nazwy"}</strong>
                  <small>
                    {device.isCurrent && (
                      <span class="sync-current" data-testid="sync-current">
                        To urządzenie
                      </span>
                    )}
                    Dodano{" "}
                    {new Date(device.createdAt).toLocaleString("pl-PL", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </small>
                </div>
                {!selected() && (device.isCurrent || props.canManage) && (
                  <div class="sync-device-actions">
                    <Button
                      variant="icon"
                      aria-label="Zmień nazwę"
                      title="Zmień nazwę"
                      data-testid="sync-rename"
                      disabled={flow.busy()}
                      ref={(node) => {
                        renameButtons.set(device.id, node);
                      }}
                      onClick={() => select(device, "name")}
                    >
                      <Icon name="edit" />
                    </Button>
                    {!device.isCurrent && (
                      <Button
                        variant="text"
                        data-testid="sync-revoke"
                        ref={(node) => {
                          revokeButtons.set(device.id, node);
                        }}
                        disabled={flow.busy()}
                        onClick={() => select(device, "remove")}
                      >
                        Odłącz
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {selected() && (
                <form
                  class="data-group"
                  ref={editor}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void apply(
                      device,
                      removing()
                        ? undefined
                        : String(new FormData(event.currentTarget).get("deviceName")).trim(),
                    );
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && !flow.busy()) {
                      event.preventDefault();
                      cancel(device.id);
                    }
                  }}
                >
                  {removing() ? (
                    <p>
                      Odłączyć urządzenie „
                      <bdi data-testid="sync-remove-name">{device.name ?? "Bez nazwy"}</bdi>”?
                      Straci dostęp do wspólnych danych. Dane lokalne pozostaną na urządzeniu.
                    </p>
                  ) : (
                    <DeviceName initial={device.name} editing busy={flow.busy()} />
                  )}
                  <div class="data-pair">
                    <Button
                      disabled={flow.busy()}
                      data-testid="sync-device-cancel"
                      onClick={() => cancel(device.id)}
                    >
                      Anuluj
                    </Button>
                    <Button
                      type="submit"
                      disabled={flow.busy()}
                      variant={removing() ? "danger" : "primary"}
                      data-testid={removing() ? "sync-revoke-confirm" : "sync-rename-save"}
                    >
                      {removing() ? "Odłącz urządzenie" : "Zapisz nazwę"}
                    </Button>
                  </div>
                </form>
              )}
            </section>
          );
        }}
      </For>
    </div>
  );
}
