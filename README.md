# Snake

A minimal arcade snake game. A yellow snake chases glossy red balls across a black grid.

## Run it

**Double-click `start.command`.** It installs dependencies on first run, starts the game, and opens it in your browser.

Or from a terminal:

```bash
npm install
npm run dev
```

Then open <http://127.0.0.1:5173>.

> No Node.js? This project includes a portable copy in `.tools/node` (Node 26 LTS) that `start.command` uses automatically. If you have Node 20+ installed system-wide, that is used instead.

## Controls

- **Direction buttons** — tap the four-button pad below the board.
- **Keyboard** — arrow keys or WASD.
- **Touch** — swipe anywhere on the board.
- **Pause** — Space, P, or the small button in the top-right corner.
- **Restart** — Enter when the game is over, or the Play again button.

## How it plays

- Eat the red balls to grow the snake and raise your score.
- The snake gets a little faster with every ball.
- Hitting a wall or your own body ends the run.
- Your best score is saved in the browser.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the game at `:5173` |
| `npm run build` | Typecheck and build into `dist/` |
| `npm run start` | Serve the production build at `:5173` |
| `npm run typecheck` | TypeScript check |

## Project layout

```
index.html              Vite entry
src/App.tsx             Game loop, controls, and canvas rendering
src/index.css           All styling
public/favicon.svg      Snake favicon
```
