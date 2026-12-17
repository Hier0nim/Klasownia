import { createSignal } from "solid-js";

/** Full save failures for the toast and editors, with short labels for the footer. */
export const saveNotices = {
  saved: "",
  unsupported: "Nie zapisano zmiany. Synchronizacja nie obsługuje tej czynności.",
  damaged:
    "Nie można odczytać zapisu Klasowni. Otwórz „Moje dane”, aby pobrać uszkodzony zapis lub wczytać kopię.",
  stale:
    "Inna karta zapisała nowsze dane. Pobierz kopię tej karty przez „Moje dane”, zanim odświeżysz stronę.",
  unavailable:
    "Przeglądarka nie zapisała zmian. Pobierz kopię przez „Moje dane” i zostaw tę kartę otwartą.",
};

const labels = {
  saved: "",
  unsupported: "Nieobsługiwana zmiana",
  damaged: "Uszkodzony zapis",
  stale: "Nowszy zapis w innej karcie",
  unavailable: "Nie zapisano zmian",
};

export const [saveState, setSaveState] = createSignal<keyof typeof saveNotices>("saved");
export const saveLabel = () => labels[saveState()];
