import { installHints } from "../ui/hints.ts";
import { requireId } from "../ui/dom.ts";
import { render } from "@solidjs/web";
import { BoardButton } from "../ui/controls.tsx";
import { Header } from "./header.tsx";
import { initialize as initializeOcenomat, Ocenomat } from "../features/ocenomat/ocenomat.tsx";
import { BackupControl } from "./backup-dialog.tsx";
import { initialize } from "./workspace.tsx";
import { persistence } from "./browser-storage.ts";
import { SaveNotice } from "./save-notice.tsx";
import "../theme/base.css";
import "./layout.css";
import "../features/ocenomat/ocenomat.css";

/** Mount the shared app shell before connecting existing activity logic. */
function App() {
  return (
    <>
      <Header />
      <SaveNotice />
      <BoardButton exit class="board-exit" data-action="board" />
      <main class="shell" id="main" tabindex="-1">
        <div id="activity-view"></div>
        <Ocenomat />
      </main>
      <footer class="app-footer">
        <div class="shell">
          <span>Klasownia</span>
          <div class="local-tools">
            <span id="local-label">Dane zapisują się w tej przeglądarce.</span>
            <BackupControl damaged={persistence.damaged} ocenomat={() => ocenomat} />
          </div>
        </div>
      </footer>
      <dialog id="dialog" class="kl-dialog dialog" aria-labelledby="dialog-title"></dialog>
      <div id="status" class="alert" role="status" hidden></div>
    </>
  );
}

render(() => <App />, requireId("app"));
const ocenomat = initializeOcenomat();
initialize(ocenomat);
installHints(document);
