import { useSession } from '@/features/session/session-context';

export function HomePage() {
  const { me } = useSession();
  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-2 py-8">
      <h1 className="text-3xl font-bold tracking-tight">Inicio</h1>
      <p className="text-lg text-muted-foreground">Hola, {me?.user.name}.</p>
    </section>
  );
}
