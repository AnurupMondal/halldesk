// Every page reads the signed-in person, so pages stream in behind this placeholder.
export default function Loading() {
  return <div className="mono-label mx-auto w-full max-w-6xl p-6" role="status">Loading…</div>
}
