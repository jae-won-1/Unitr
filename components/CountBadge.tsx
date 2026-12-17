// The red count on Home's Team finance and Availability tiles: something is
// waiting on the viewer — a request they still owe on, a question they haven't
// answered. It clears when they pay or answer, not when they look.
// `corner` pins it to the top-right of a `relative` icon, as on the phone.
export default function CountBadge({ count, corner = false }: { count: number; corner?: boolean }) {
  if (count <= 0) return null;
  return (
    <span
      aria-label={`${count} waiting on you`}
      className={`min-w-[19px] h-[19px] px-1 rounded-full bg-danger text-white text-[10px] font-bold flex items-center justify-center flex-shrink-0 ${
        corner ? "absolute -top-1 -right-1 ring-2 ring-surface" : ""}`}>
      {count > 9 ? "9+" : count}
    </span>
  );
}
