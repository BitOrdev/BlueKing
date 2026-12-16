export default function Modal() {
  return (
    <dialog id="modal">
      <div className="modal-inner">
        <button className="close" id="closeModal" aria-label="Close">
          ×
        </button>
        <div id="modalContent" />
      </div>
    </dialog>
  );
}
