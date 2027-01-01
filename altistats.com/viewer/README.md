# The new viewer

The home page of [altistats.com](https://altistats.com/): games, players and their stats around a player for `.pb` recordings. Links to `/viewer/` lead there, and the old home page is at `/old`. Plain JavaScript, no build step and no libraries. The Haxe viewer is at `/viewer/old/`.

- `page/`: what the browser gets. `js/` is the player, `home/` the games and stats around it.
- `data/make-data.py`: writes the lists and stats that the home page reads, out of `stats.db`, which it only reads. `data/viewer-data.cron` runs it every 5 minutes.

## Pictures, maps and sounds

They come from the game, so they aren't in this repository. They are on the server; `pictures.txt` lists them. Uploading leaves them alone.

## Commands

Run these in `altistats.com/`:

- `just upload-new-viewer`: after a change in `page/`
- `just upload-viewer-data`: after a change in `data/`
- `just pull-viewer-pictures`: gets the pictures (about 110 MB). Then serve `page/` with any web server and drop a recording on the page.

## Settings

In the first lines of `page/viewer.html`:

- `data-replays`: where the recordings are
- `data-home`: the script with the games and stats around the player
- `data-exit`: a page of a game, for the button in the player when there is no `data-home`

The names of seasons and cups are at the top of `data/make-data.py`. One that isn't there gets its name from the database.
