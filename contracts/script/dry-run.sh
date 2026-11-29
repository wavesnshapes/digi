#!/usr/bin/env bash
# The spawn dry run: open the spawn, order by wallet, deliver, read the digi back, transfer it, close, withdraw.
# Works against any chain the contract is on. Used locally (anvil) and for the Sepolia rehearsal.
#
#   RPC_URL    the chain
#   DIGI       the contract address
#   OWNER_KEY  private key of the contract owner (test keys only, never a mainnet key in a shell)
#   BUYER_KEY  private key of a second funded account
#   CARD_KEY   optional: private key of a third funded account, to rehearse the card path and its hold
#   LOCAL_CHAIN  set to 1 on anvil, so the script mines blocks itself instead of waiting for them
set -euo pipefail
: "${RPC_URL:?}" "${DIGI:?}" "${OWNER_KEY:?}" "${BUYER_KEY:?}"
call() { cast call --rpc-url "$RPC_URL" "$DIGI" "$@"; }
send() { local key=$1; shift; cast send --rpc-url "$RPC_URL" --private-key "$key" "$DIGI" "$@" >/dev/null; }
owner=$(cast wallet address --private-key "$OWNER_KEY")
buyer=$(cast wallet address --private-key "$BUYER_KEY")
price=$(call 'price()(uint256)' | cut -d' ' -f1)
echo "contract $DIGI on chain $(cast chain-id --rpc-url "$RPC_URL")"
echo "max supply $(call 'MAX_SUPPLY()(uint256)'), generator version $(call 'GENERATOR_VERSION()(uint16)'), price $price wei"

echo "1. owner opens the spawn"
send "$OWNER_KEY" 'setOpen(bool)' true

# Step 2 of a spawn. Waits until the order at the front can be delivered, then delivers. Anyone may send this.
deliver() {
  local ready
  ready=$(call 'orderOf(uint256)(address,uint256,uint256,uint64)' "$(call 'orderCount()(uint256)' | cut -d' ' -f1)" | sed -n 3p | cut -d' ' -f1)
  while [ "$(cast block-number --rpc-url "$RPC_URL")" -le "$ready" ]; do
    if [ -n "${LOCAL_CHAIN:-}" ]; then cast rpc --rpc-url "$RPC_URL" evm_mine >/dev/null; else sleep 4; fi
  done
  send "$1" 'deliver(uint256)' 10
}

echo "2. buyer orders one digi (pays now, gets nothing yet)"
send "$BUYER_KEY" 'spawn(uint256)' 1 --value "$price"
[ "$(call 'pending()(uint256)' | cut -d' ' -f1)" = 1 ] || { echo "FAIL: order not pending"; exit 1; }
[ "$(call 'totalSupply()(uint256)' | cut -d' ' -f1)" = 0 ] || { echo "FAIL: minted before delivery"; exit 1; }
echo "   a different account delivers it two blocks later"
deliver "$OWNER_KEY"
id=$(call 'totalSupply()(uint256)' | cut -d' ' -f1)
echo "   token $id: owner $(call 'ownerOf(uint256)(address)' "$id"), seed $(call 'seedOf(uint256)(uint32)' "$id" | cut -d' ' -f1)"
echo "   tokenURI $(call 'tokenURI(uint256)(string)' "$id")"
[ "$(call 'ownerOf(uint256)(address)' "$id")" = "$buyer" ] || { echo "FAIL: buyer does not own it"; exit 1; }
seed_before=$(call 'seedOf(uint256)(uint32)' "$id")

echo "3. buyer transfers it to the owner account, ownership reads back"
send "$BUYER_KEY" 'transferFrom(address,address,uint256)' "$buyer" "$owner" "$id"
[ "$(call 'ownerOf(uint256)(address)' "$id")" = "$owner" ] || { echo "FAIL: transfer did not land"; exit 1; }
[ "$(call 'seedOf(uint256)(uint32)' "$id")" = "$seed_before" ] || { echo "FAIL: seed changed"; exit 1; }

if [ -n "${CARD_KEY:-}" ]; then
  card=$(cast wallet address --private-key "$CARD_KEY")
  echo "4. card path: owner names the card spawner and allows it one digi, it orders a held digi for the buyer"
  send "$OWNER_KEY" 'setCardSpawner(address)' "$card"
  send "$OWNER_KEY" 'setCardAllowance(uint256)' 1
  send "$CARD_KEY" 'spawnHeld(address,uint256)' "$buyer" 1
  if send "$CARD_KEY" 'spawnHeld(address,uint256)' "$buyer" 1 2>/dev/null; then
    echo "FAIL: card spawner went past its allowance"; exit 1
  fi
  deliver "$CARD_KEY"
  hid=$(call 'totalSupply()(uint256)' | cut -d' ' -f1)
  echo "   token $hid held until $(call 'heldUntil(uint256)(uint64)' "$hid" | cut -d' ' -f1) (unix seconds)"
  if send "$BUYER_KEY" 'transferFrom(address,address,uint256)' "$buyer" "$owner" "$hid" 2>/dev/null; then
    echo "FAIL: a held digi was transferred"; exit 1
  fi
  echo "   transfer during the hold was refused, as it should be"
  send "$OWNER_KEY" 'setCardSpawner(address)' 0x0000000000000000000000000000000000000000
fi

echo "5. owner closes the spawn and withdraws"
send "$OWNER_KEY" 'setOpen(bool)' false
before=$(cast balance --rpc-url "$RPC_URL" "$DIGI")
send "$OWNER_KEY" 'withdraw(address)' "$owner"
echo "   withdrew $before wei, contract now holds $(cast balance --rpc-url "$RPC_URL" "$DIGI")"
echo "dry run passed"
