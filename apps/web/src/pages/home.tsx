import { Button } from '@/components/ui/button';

export function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center gap-6 p-8 text-center">
      <h1 className="text-4xl font-bold tracking-tight md:text-5xl">LubriFlow</h1>
      <p className="text-lg text-muted-foreground">Workshop management, ready for the tablet.</p>
      <Button size="lg">Get started</Button>
    </main>
  );
}
