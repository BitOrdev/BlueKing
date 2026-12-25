import Header from "./layout/Header";
import SwapModal from "./swap/SwapModal";
import Footer from "./layout/Footer";
import PlayView from "./game/PlayView";
import Leaderboard from "./leaderboard/Leaderboard";
import Toast from "./feedback/Toast";
import Modal from "./feedback/Modal";
import ResultDialog from "./feedback/ResultDialog";
import SettlementDialog from "./feedback/SettlementDialog";

// Static UI sections keep stable IDs for the game controller. Each can be
// replaced independently as long as its documented DOM contract is retained.
export default function GameShell() {
  return (
    <>
      <Header />
      <main>
        <PlayView />
        <Leaderboard />
        <Footer />
      </main>
      <Toast />
      <Modal />
      <SwapModal />
      <ResultDialog />
      <SettlementDialog />
    </>
  );
}
