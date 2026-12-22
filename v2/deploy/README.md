# The home server

```
push to "deployment" ─→ GitHub: tests, then builds two images (ghcr.io)
                                         │
Docker VM, every minute: new commit and images there?
  → back up the scores → switch → check it answers → or go back
                                         │
player ─→ Cloudflare ─→ cloudflared (its own stack) ─→ VM:8090 ─→ web ─→ api
                                         │
VM, every hour: checked copy of the scores ─→ Proxmox fetches it to its second disk
```

The server only ever makes outgoing connections; no port is open on the router
and GitHub holds no key to the server.

## Releasing

```sh
git checkout deployment && git merge v2.1 && git push
```

Live a few minutes later. A commit whose tests fail is never deployed; one that
does not start is rolled back by itself. To undo a release that works but is
bad: `git revert` it on `deployment` and push.

## On the VM (/opt/hack-the-dice)

```sh
journalctl -u hack-the-dice-update -f          # releases as they happen
cat /opt/hack-the-dice/state/live              # the commit running now
ls /opt/hack-the-dice/backups                  # score backups
/opt/hack-the-dice/repo/v2/deploy/restore.sh board-….sqlite   # put one back
systemctl list-timers 'hack-the-dice*'
```

If the VM is gone, the copies are on the Proxmox host under
`/mnt/media/hack-the-dice-backups`. Set the server up again, copy one into
`backups/`, and run `restore.sh`.

## Setting it up

1. VM: `install.sh` (its first lines say how).
2. Proxmox: `proxmox/install.sh user@vm /mnt/media`; put the line it prints into
   the VM user's `~/.ssh/authorized_keys`.
3. Cloudflare dashboard, Zero Trust, the existing tunnel: add a published
   application with the game's hostname and the service `http://<vm>:8090`.
