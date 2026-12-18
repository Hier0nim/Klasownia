/** Paths on the same 24-unit grid as the tool marks. */
const paths = {
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2",
  sync: "M20 10a8 8 0 0 0-14-3L3 10m0-5v5h5m-4 4a8 8 0 0 0 14 3l3-3m0 5v-5h-5",
  alert: "M12 9v4m0 4h.01M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3Z",
  data: "M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18",
  close: "m6 6 12 12M18 6 6 18",
  back: "M20 12H4m7-7-7 7 7 7",
  next: "m9 6 6 6-6 6",
  devices:
    "M12 16H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v1M9 16v4m-3 0h6M16 9h5a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zm2 9h1",
  code: "M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M7 12h.2M12 12h.2M17 12h.2",
  mail: "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm-1 2 9 6 9-6",
  key: "M10 14a6 6 0 1 1 4 4L11 21H3v-4l6-6M17 8h.1",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4",
  upload: "M12 15V3m-5 5 5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4",
  logout: "M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5m0-8h11m-5-5 5 5-5 5",
  plus: "M5 12h14M12 5v14",
  trash: "M4 6h16M9 6V3h6v3m-9 0 1 14h10l1-14m-8 4v6m4-6v6",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
  edit: "m15 5 4 4M4 20l5-1L20 8a3 3 0 0 0-4-4L5 15z",
  check: "m5 12 4 4L19 6",
  pin: "m14 3 7 7-3 1-3 5-2-2-6 6 6-6-3-3 5-3z",
  grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
};

/** Decorative icon. Its control supplies the accessible name. */
export function Icon(props: { name: keyof typeof paths }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width={props.name === "grip" ? 3 : 1.65}
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d={paths[props.name]} />
    </svg>
  );
}
