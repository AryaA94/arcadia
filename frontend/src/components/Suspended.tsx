import { AccountActions } from "./AccountSection";

/** Shown instead of the app when the server says this browser's account is suspended. */
export function Suspended() {
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-4 p-6">
      <h1 className="page-title">Account suspended</h1>
      <p className="text-dim">
        This account has been suspended, so Arcadia can't be used with it right now. If you think this is a mistake, contact whoever runs this site.
        You can still download your data or delete the account.
      </p>
      <AccountActions onDeleted={() => window.location.assign("/")} />
    </div>
  );
}
