/** A person's picture, or their initial on a neutral disc. */
export function Avatar({ name, picture, size = 36 }: { name: string; picture?: string | null; size?: number }) {
  const style = { width: size, height: size, fontSize: size * 0.42 };
  if (picture) return <img src={picture} alt="" referrerPolicy="no-referrer" className="shrink-0 rounded-full object-cover" style={style} />;
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center rounded-full bg-raised font-semibold text-ink ring-1 ring-line-strong" style={style}>
      {(name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}
