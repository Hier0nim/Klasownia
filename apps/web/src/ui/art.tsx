import type { JSX } from "@solidjs/web";
import type { Tool } from "../app/tools.ts";

/** Illustrated objects for the six launcher cards, in a 122 by 100 view box. */
const art: Record<Tool, () => JSX.Element> = {
  sklady: () => (
    <>
      <g transform="rotate(-12 48 52)">
        <path fill="#799acf" d="M12 80v-8a22 22 0 0 1 44 0v8Z" />
        <circle fill="#fffdf3" cx="34" cy="38" r="15" />
      </g>
      <g transform="rotate(12 78 40)">
        <path fill="#ffb799" d="M58 75v-9a22 22 0 0 1 44 0v9Z" />
        <circle fill="#fffdf3" cx="80" cy="32" r="15" />
      </g>
      <path fill="#ffe17f" d="M37 89v-6a23 23 0 0 1 46 0v6Z" />
      <circle fill="#fffdf3" cx="60" cy="52" r="16" />
      <path d="M55 51v2m10-2v2m-8 5q3 3 6 0" />
    </>
  ),
  gramy: () => (
    <>
      <g transform="rotate(9 60 50)">
        <circle cx="60" cy="51" r="39" fill="#fffdf3" />
        <g fill="#30363b">
          <path d="m60 33 16 11-6 18H50l-6-18Z M48 15l12 6 12-6q-12-5-24 0 M22 46l10-6 1-16q-10 10-11 22 M98 46 88 40l-1-16q10 10 11 22 M27 71l14 3 7 14q-15-5-21-17 M93 71l-14 3-7 14q15-5 21-17" />
        </g>
        <path d="M60 21v12M32 40l12 4m44-4-12 4M50 62l-9 12m29-12 9 12" />
      </g>
      <path d="M6 48h8M9 33l8 3m82 29 10 4m-15 6 6 6" />
    </>
  ),
  losik: () => (
    <>
      <g transform="rotate(-17 53 53)">
        <rect x="22" y="13" width="56" height="73" rx="8" fill="#9d8bd4" />
        <path d="M31 25h10M31 32h5" />
      </g>
      <g transform="rotate(12 69 55)">
        <rect x="43" y="17" width="55" height="73" rx="8" fill="#fffdf4" />
        <path fill="#ffd65d" d="m70 32 6 13 14 2-10 10 2 14-12-7-13 7 3-14-10-10 14-2Z" />
      </g>
      <path d="M106 12v13m-6-7h12M13 68v12m-6-6h12" />
    </>
  ),
  cyk: () => (
    <>
      <g transform="rotate(12 63 50)">
        <path fill="#ffd765" d="M53 5h20v9H53zM58 14h10v10H58zM83 29l8-10 8 7-9 11" />
        <circle cx="63" cy="56" r="36" fill="#5a9e85" />
        <circle cx="63" cy="56" r="29" fill="#fffdf4" />
        <path d="M63 32v5m24 19h-5M63 80v-5M39 56h5M63 56l10-15" />
        <circle cx="63" cy="56" r="3" fill="#30363b" />
      </g>
      <path d="M9 40h12M4 51h14M11 62h8" />
    </>
  ),
  ocenomat: () => (
    <>
      <g transform="rotate(-5 54 48)">
        <rect x="11" y="14" width="87" height="71" rx="4" fill="#dca552" />
        <rect x="7" y="10" width="87" height="71" rx="4" fill="#fffdf3" />
        <path d="M35 10h31v71H35z" fill="#ffd45c" />
        <path d="M7 25h28M7 40h28M7 56h28M66 25h28M66 40h28M66 56h28M35 55h31M35 68h31" />
        <rect x="41" y="23" width="19" height="15" rx="2" fill="#9bc9e9" />
        <path d="M47 45h7" />
      </g>
      <g transform="rotate(6 88 71)">
        <path d="M65 60 81 49h32L99 60Z" fill="#ffdfaa" />
        <path d="M99 60 113 49v30L99 91Z" fill="#ce9155" />
        <path d="M65 60h34v31H65z" fill="#f1b878" />
        <path d="M78 70V60l15-11h8L86 60v10Z" fill="#fff6d7" stroke-width="2.1" />
        <path d="M72 84h9" stroke-width="2.4" />
      </g>
    </>
  ),
  klasy: () => (
    <>
      <g transform="rotate(10 62 50)">
        <rect x="30" y="10" width="64" height="81" rx="6" fill="#8da8e2" />
        <rect x="26" y="7" width="64" height="81" rx="6" fill="#fffdf5" />
        <path d="M20 20h12M20 34h12M20 48h12M20 62h12M20 76h12M42 25h35M42 37h24M42 49h17M42 61h14" />
        <path fill="#ffd35c" d="m64 76 3-16 31-37 10 9-31 37Z" />
        <path fill="#f3a29b" d="m98 23 5-6q3-4 7 0l4 4q3 3 0 5l-6 6Z" />
        <path d="m67 60 10 9m-10 0 4 3" />
      </g>
    </>
  ),
};

/** Draw the subject for props.tool using the same ink across themes. */
export function Illustration(props: { tool: Tool }) {
  return (
    <svg
      class="subject"
      viewBox="0 0 122 100"
      aria-hidden="true"
      fill="none"
      stroke="#29343b"
      stroke-width="2.8"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      {art[props.tool]()}
    </svg>
  );
}
