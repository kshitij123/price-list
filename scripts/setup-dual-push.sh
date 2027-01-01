#!/usr/bin/env bash
# One-time setup (per clone): make `git push origin <branch>` update BOTH repos at once,
# so sahiljain98/price-list and kshitij123/price-list always hold identical branches/tags.
#
#   fetch (pull):  https://github.com/sahiljain98/price-list.git   (unchanged)
#   push 1:        git@github-personal:sahiljain98/price-list.git  (Sahil's repo)
#   push 2:        git@github-personal:kshitij123/price-list.git   (Kshitij's fork)
#
# Requirements: the SSH alias "github-personal" in ~/.ssh/config (key for the
# kshitij123 account) and Write access to both repos (kshitij123 is a collaborator
# on sahiljain98/price-list and owns the fork).
#
# Usage:  bash scripts/setup-dual-push.sh
# Then:   git push origin feature/scan-parchi     # one branch, both repos
#         git push origin --all && git push origin --tags   # all branches + tags, both repos
#
# Note: push URLs live in this clone's .git/config, so run this once on each
# machine/clone. To push to only one repo, use its full URL explicitly, e.g.
# git push git@github-personal:kshitij123/price-list.git feature/scan-parchi
set -euo pipefail

SAHIL="git@github-personal:sahiljain98/price-list.git"
FORK="git@github-personal:kshitij123/price-list.git"

# Replace any existing push URLs with exactly these two (idempotent).
git config --unset-all remote.origin.pushurl 2>/dev/null || true
git config --add remote.origin.pushurl "$SAHIL"
git config --add remote.origin.pushurl "$FORK"

echo "origin now configured as:"
git remote -v
echo
echo "Verify both repos match with:"
echo "  git ls-remote git@github-personal:sahiljain98/price-list.git"
echo "  git ls-remote git@github-personal:kshitij123/price-list.git"
