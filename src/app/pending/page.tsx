export default function PendingPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="max-w-sm rounded-lg border border-slate-200 bg-white p-6 text-sm shadow-sm">
        <h1 className="mb-2 text-lg font-semibold text-brand">Waiting for approval</h1>
        <p className="text-slate-600">Your account is created. Ask the admin to approve it on the Users page, then reload this page.</p>
        <form action="/auth/signout" method="post" className="mt-4">
          <button className="text-brand underline">Sign out</button>
        </form>
      </div>
    </main>
  );
}
