/**
 * Shown in place of a demo whose server action failed.
 *
 * @param props.onRetry - Runs the request again
 */
export function DemoError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="alert alert-error" role="alert">
      This didn&apos;t load.{" "}
      <button type="button" className="alert-retry" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
