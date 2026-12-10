/** Paths on the same 24-unit grid as the tool marks. */
const paths = {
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
