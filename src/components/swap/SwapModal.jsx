import { SLIPPAGE_PERCENT } from "../../domain/swap/policy.js";

export default function SwapModal() {
  return (
    <dialog id="swapDialog" className="swap-dialog" aria-labelledby="swapTitle">
      <div className="swap-inner">
        <div className="swap-heading">
          <div className="swap-title-block">
            <span className="swap-heading-icon" aria-hidden="true">
              ⇄
            </span>
            <div>
              <h2 id="swapTitle">Swap</h2>
              <p>ETH ⇄ USDC on Base</p>
            </div>
          </div>
          <button
            type="button"
            id="swapClose"
            className="swap-close"
            aria-label="Close swap"
          >
            ×
          </button>
        </div>
        <div className="swap-network">
          <span className="swap-chain">
            <img src="/base-mark.png" alt="" /> Base Mainnet
          </span>
          <span
            id="swapWalletStatus"
            className="swap-wallet-status"
            data-state="disconnected"
          >
            Not connected
          </span>
        </div>
        <div id="swapForm">
          <div className="swap-token-card swap-pay-card">
            <div className="swap-token-top">
              <label htmlFor="swapAmount">You pay</label>
              <button type="button" id="swapMax" className="swap-max" disabled>
                MAX
              </button>
            </div>
            <div className="swap-amount-line">
              <input
                id="swapAmount"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.0"
                aria-label="ETH amount"
                aria-describedby="swapHelp"
              />
              <span className="swap-token">
                <span
                  id="swapInputIcon"
                  className="swap-token-eth"
                  aria-hidden="true"
                >
                  ♦
                </span>{" "}
                <span id="swapInputSymbol">ETH</span>
              </span>
            </div>
            <div className="swap-card-meta">
              <span>
                Balance: <span id="swapEthBalance">— ETH</span>
              </span>
            </div>
          </div>
          <div className="swap-direction">
            <button
              type="button"
              id="swapReverse"
              aria-label="Reverse swap direction"
              title="Reverse swap direction"
            >
              ⇅
            </button>
          </div>
          <div className="swap-token-card swap-receive-card">
            <div className="swap-token-top">
              <span>
                You receive <span className="swap-estimated">(estimated)</span>
              </span>
            </div>
            <div className="swap-amount-line">
              <output id="swapOutput" htmlFor="swapAmount" aria-live="polite">
                —
              </output>
              <span className="swap-token">
                <span
                  id="swapOutputIcon"
                  className="swap-token-usdc"
                  aria-hidden="true"
                >
                  $
                </span>{" "}
                <span id="swapOutputSymbol">USDC</span>
              </span>
            </div>
            <div className="swap-card-meta">
              <span>
                Balance: <span id="swapUsdcBalance">— USDC</span>
              </span>
              <span className="swap-token-note" id="swapOutputNote">
                Native USDC on Base
              </span>
            </div>
          </div>
          <dl className="swap-quote" aria-label="Quote details">
            <div>
              <dt id="swapMinimumLabel">Minimum received</dt>
              <dd id="swapMinimum">—</dd>
            </div>
            <div>
              <dt>Network fee (estimated)</dt>
              <dd id="swapGas">—</dd>
            </div>
            <div>
              <dt>Slippage tolerance</dt>
              <dd>{SLIPPAGE_PERCENT}%</dd>
            </div>
            <div>
              <dt>Quote validity</dt>
              <dd id="swapExpiry">—</dd>
            </div>
          </dl>
          <div className="swap-help-row">
            <span className="swap-info" aria-hidden="true">
              i
            </span>
            <p className="swap-help" id="swapHelp">
              Keep ETH for gas. Swap proceeds go to your wallet.
            </p>
          </div>
        </div>
        <div id="swapReview" className="swap-review" hidden>
          <h3 id="swapReviewTitle">Review swap</h3>
          <p id="swapReviewDetails" />
          <p id="swapReviewWallet" />
          <p id="swapReviewGas" />
          <button type="button" id="swapBack" className="btn outline wide">
            Back to swap
          </button>
        </div>
        <p
          id="swapNotice"
          className="swap-notice"
          role="status"
          aria-live="polite"
          hidden
        />
        <a
          id="swapExplorer"
          className="swap-explorer"
          target="_blank"
          rel="noopener noreferrer"
          hidden
        >
          View transaction on BaseScan
        </a>
        <button
          type="button"
          id="swapAction"
          className="btn primary wide swap-action"
        >
          Connect wallet
        </button>
        <p className="swap-powered">
          <span className="swap-powered-dot" aria-hidden="true"></span>
          <span>
            Powered by <strong>Uniswap</strong>
          </span>
        </p>
      </div>
    </dialog>
  );
}
