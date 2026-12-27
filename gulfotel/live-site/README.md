# Live Wifada: one program, a site for each client

`/opt/wifada-live` on the Gulfotel server. The program itself is the Coolify service of https://wifada.gulfotel.online; this folder
holds the scripts that work on its sites.

| File | What |
|---|---|
| `compose.yml` | A short file that includes Coolify's compose file. Change settings in Coolify, not here |
| `stage.env` | What differs from the test copy: port 8080, the updater's lock, emails are sent, the showcase is protected |
| `sites.sh`, `add-site.sh` | The same files as in `../test-site` |
| `check-sites.sh` | Asks every site by its address. The updater runs it after each update |
| `aliases/*.conf` | Second addresses, `address site;` a line. Mounted in the web server's `site-aliases` folder |

- The site is chosen by the address in the browser. `pms.gulfotel.online` is the owner's showcase; people open it at
  `wifada.gulfotel.online`, which is one line in `aliases/showcase.conf`. **Without that line the showcase answers 404.**
- `add-site.sh` refuses the showcase, a second site for one company, and a site that belongs to another company.
- A changed alias: `docker exec frontend-<id> nginx -t && docker exec frontend-<id> nginx -s reload`.
- The updater backs up every site before an update (`bench --site all backup --with-files`); one failed backup stops the update.
