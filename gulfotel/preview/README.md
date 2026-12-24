# Wifada preview (test.wifada.gulfotel.online)

Shows new Wifada screens before they go live. It is the real frontend code with
made-up data in place of the server, so it needs no database and saves nothing.
It is not a second Wifada: check-in, bills and anything the server does cannot be tried here.

- Built by Vercel with `bash gulfotel/preview/build.sh`; the result is in `gulfotel/preview/dist`.
- `src/new.json` lists the texts to highlight. Replace the list for each change.
- `src/main.tsx` lists the screens in the bar; `src/mock.ts` holds the sample data.
- The live address, wifada.gulfotel.online, runs on the Gulfotel server and changes only when `live` is pushed.
