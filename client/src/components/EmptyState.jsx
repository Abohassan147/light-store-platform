export default function EmptyState({ icon = '✨', title, description, action }) {
  return (
    <div className="card-premium relative flex flex-col items-center gap-3 py-16 text-center">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_50%_60%_at_50%_0%,rgba(212,175,55,0.06),transparent_70%)]" />
      <div className="icon-tile relative h-16 w-16 text-3xl">{icon}</div>
      <h3 className="relative text-lg font-bold text-white">{title}</h3>
      {description && <p className="relative max-w-md text-sm text-neutral-400">{description}</p>}
      {action && <div className="relative">{action}</div>}
    </div>
  );
}
