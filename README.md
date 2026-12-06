# Currency Converter Website (Java Backend + Login + Database)

## Features
- Convert between 10 currencies (live rates, with offline fallback)
- **Login / Register** (passwords stored as salted PBKDF2 hashes, session cookie)
- **Conversion history** (saved per user in the database)
- **Favourite currency pairs** (save / use / remove)
- **30-day rate chart** (real data from frankfurter.dev)

Guests can convert and see the chart. History and favourites need login.

## Tech
- Backend: Core Java (`com.sun.net.httpserver`) + JDBC
- Database: H2 file database locally, PostgreSQL after deployment
- Frontend: HTML, CSS, JavaScript (served by the same Java server)
- Build: Maven (`pom.xml`)

## Folder structure

```
currency-converter-website/
├── pom.xml
├── Dockerfile
├── src/main/java/com/currency/
│   ├── Main.java          # server, all API endpoints
│   ├── Database.java      # JDBC: users, sessions, history, favourites
│   ├── RateService.java   # live rates, conversion, 30-day history
│   ├── Security.java      # password hashing, session tokens
│   └── Json.java          # tiny JSON writer
└── static/
    ├── index.html  script.js     # main page
    ├── login.html  login.js      # login / register page
    └── style.css
```

## API

| Method | Endpoint | Login needed |
|--------|----------|--------------|
| GET | `/api/rates` | no |
| GET | `/api/convert?from=USD&to=INR&amount=100` | no (history saved if logged in) |
| GET | `/api/chart?from=USD&to=INR` | no |
| POST | `/api/register`, `/api/login` (form: username, password) | no |
| GET | `/api/me` | no |
| POST | `/api/logout` | yes |
| GET | `/api/history` | yes |
| POST | `/api/history/clear` | yes |
| GET | `/api/favorites` | yes |
| POST | `/api/favorites/add`, `/api/favorites/remove` (form: from, to) | yes |

## Run on your computer

Requirements: JDK 17+ and Maven 3.9+ (check: `java -version`, `mvn -v`).

```
mvn package
java -jar target/app.jar
```

Open http://localhost:8080. A local database is created automatically in the `data/` folder.
Run the commands from the project root (the server reads the `static` folder from there).

## Deploy on Render (free)

### 1. Put the code on GitHub
```
git init
git add .
git commit -m "Currency converter v2"
git branch -M main
git remote add origin https://github.com/<your-username>/currency-converter.git
git push -u origin main
```

### 2. Create the PostgreSQL database
1. Render dashboard > **New +** > **PostgreSQL**.
2. Name: `currency-db`, plan: **Free**, then **Create Database**.
3. Open the database page and copy the **Internal Database URL**.

(Render's free database limits can change, so read the plan details on the page. Alternatives with free Postgres: Neon, Supabase.)

### 3. Create the web service
1. **New +** > **Web Service** > select your GitHub repository.
2. **Runtime / Language = Docker**, **Instance type = Free**.
3. Open **Environment** > **Add Environment Variable**:
   - Key: `DATABASE_URL`
   - Value: the Internal Database URL from step 2
4. Click **Create Web Service**. Wait for the build (3-6 minutes).
5. Open the public `https://....onrender.com` link. Register an account and test.

Tables are created automatically on the first start.

### Notes
- Free web services sleep after inactivity; the first request can take 30-60 seconds.
- Every `git push` to `main` redeploys automatically.
- Never put the database URL in your code or GitHub. Use the environment variable only.
