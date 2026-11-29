#!/usr/bin/env bash
# The spawn dry run: open the spawn, spawn by wallet, read the digi back, transfer it, close, withdraw.
# Works against any chain the contract is on. Used locally (anvil) and for the Sepolia rehearsal.
#
#   RPC_URL    the chain
#   DIGI       the contract address
#   OWNER_KEY  private key of the contract owner (test keys only, never a mainnet key in a shell)
#   BUYER_KEY  private key of a second funded account
#   CARD_KEY   optional: private key of a third funded account, to rehearse the card path and its hold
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

echo "2. buyer spawns one digi"
send "$BUYER_KEY" 'spawn(uint256)' 1 --value "$price"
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
  echo "4. card path: owner names the card spawner, it spawns a held digi to the buyer"
  send "$OWNER_KEY" 'setCardSpawner(address)' "$card"
  send "$CARD_KEY" 'spawnHeld(address,uint256)' "$buyer" 1 --value "$price"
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
