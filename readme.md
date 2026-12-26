# Padho AI

A study tracker for organising subjects into topics and following your progress, page by page.

## Features

- Sign up, sign in and log out
- Private subjects for each user
- Topics with page ranges (for example `1-5, 8`)
- Mark topics done or undo them, with completion date and time (IST)
- Topic completion percentage and unique pages covered
- Light and dark mode

## Built with

Node.js, Express 5, EJS and MongoDB.

## Requirements

- Node.js 22.9 or newer
- A MongoDB database, such as a MongoDB Atlas cluster

## Setup

```bash
git clone https://github.com/pubgplayerani-droid/padhoAI.git
cd padhoAI
npm install
npm install --save-dev nodemon
```

Create a `.env` file in the project folder:

```env
DB_STRING=your_mongodb_connection_string
APP_USERNAME=admin
APP_PASSWORD=choose_a_strong_password
MONGODB_DB=study_tracker
PORT=3000
```

| Variable | Required | Purpose |
|---|---|---|
| `DB_STRING` | Yes | MongoDB connection string (`MONGODB_URI` also works) |
| `APP_PASSWORD` | First run | Password for the first user |
| `APP_USERNAME` | No | First user's name (default `admin`) |
| `MONGODB_DB` | No | Database name (default `study_tracker`) |
| `PORT` | No | Server port (default `3000`) |

Never commit your `.env` file.

Start the app:

```bash
npm start
```

Then open http://localhost:3000.

On startup, a sample **Networking** subject (90 pages) is added for the first user if it doesn't exist. To seed without starting the server, run `npm run seed`.

## Project structure

```
server.js     Routes and server startup
db.js         MongoDB queries and progress stats
auth.js       Password and session token hashing
seed.js       Sample Networking subject
views/        EJS pages
public/       Images
```

## Security

Passwords are hashed with scrypt. Session tokens are stored hashed, expire after 7 days and are sent in HttpOnly, SameSite=Strict cookies.

Sign-up is open to anyone who can reach the site, and login attempts are not rate limited.

## Author

[Anirudha Chakraborty](https://www.linkedin.com/in/anirudha-chakraborty-5ab7a9344/)