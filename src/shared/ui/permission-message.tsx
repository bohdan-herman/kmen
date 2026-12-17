/** "No permission" (03 §22): neutral, not red; says who can change it. */
export function PermissionMessage({ title, body }: { title: string; body: string }) {
  return (
    <section className="flex max-w-prose flex-col gap-2">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-md text-fg-muted">{body}</p>
    </section>
  );
}
