export default function Toast() {
  return (
    <div className="toast-layer" id="toastLayer" aria-label="Notifications">
      <div
        className="toast"
        id="toast"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        hidden
      >
        <span className="toast-icon" id="toastIcon" aria-hidden="true" />
        <div>
          <strong id="toastTitle" />
          <p id="toastText" />
        </div>
        <button id="closeToast" aria-label="Dismiss notification">
          ×
        </button>
      </div>
    </div>
  );
}
