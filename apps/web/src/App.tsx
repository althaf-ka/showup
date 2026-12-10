import { HEALTH_PATH } from "@showup/shared/health";

export function App() {
  return (
    <main className="mx-auto max-w-xl px-6 py-24 text-stone-900">
      <h1 className="text-5xl font-bold tracking-tight">ShowUp</h1>
      <p className="mt-3 text-xl">Meet. Move. Repeat.</p>
      <p className="mt-8 text-stone-700">
        ShowUp pairs solo gym-goers for light cardio. This is the development
        scaffold.
      </p>
      {import.meta.env.DEV && (
        <a className="mt-4 inline-block font-medium underline" href={HEALTH_PATH}>
          API health
        </a>
      )}
    </main>
  );
}
