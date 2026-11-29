import { useId } from "react";

export function Fluid() {
  const id = useId();
  return (
    <svg aria-hidden="true" viewBox="0 0 300 260" className="fluid">
      <path
        fill="#111111"
        d="M154 24c19-6 18 28 34 30 16 2 28-24 40-12 12 12-9 31-1 43 8 13 38 1 41 18 3 16-26 22-25 38 1 16 34 21 26 38-7 16-32 0-44 11-12 11 1 40-15 45-17 6-21-24-37-23-15 1-23 33-39 26-15-6-2-32-15-41-13-9-35 12-45-1-11-14 15-31 9-46-6-15-37-9-38-26-1-18 31-16 34-32 3-15-24-32-12-44 12-13 30 12 44 6 15-6 10-29 24-30 14-2 9 24 19 25 11 1 8-21 20-25Z"
      />
      <ellipse cx="149" cy="125" rx="50" ry="55" fill={`url(#${id})`} />
      <defs>
        <radialGradient id={id} cx=".3" cy=".25" r=".8">
          <stop stopColor="#444" />
          <stop offset=".65" stopColor="#191919" />
          <stop offset="1" stopColor="#111" />
        </radialGradient>
      </defs>
    </svg>
  );
}
