@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ==========================================
echo  Khoi dong EXAMINI (Docker)
echo ==========================================

where docker >nul 2>&1
if errorlevel 1 (
  echo Khong tim thay Docker. Hay cai va mo Docker Desktop truoc.
  goto :fail
)
docker info >nul 2>&1
if errorlevel 1 (
  echo Docker Desktop chua san sang. Hay mo Docker Desktop va thu lai.
  goto :fail
)

rem BuildKit cache mounts require Docker Desktop's Buildx and Compose CLI plugins.
docker buildx version >nul 2>&1
if errorlevel 1 (
  set "DOCKER_CONFIG=%USERPROFILE%\.docker"
  docker buildx version >nul 2>&1
  if errorlevel 1 (
    echo Khong tim thay Docker Buildx. Kiem tra DOCKER_CONFIG hoac cap nhat Docker Desktop.
    goto :fail
  )
)
docker compose version >nul 2>&1
if errorlevel 1 goto :legacy_compose
set "COMPOSE=docker compose"
goto :compose_ready

:legacy_compose
echo Khong tim thay Docker Compose plugin. Kiem tra DOCKER_CONFIG hoac cap nhat Docker Desktop.
goto :fail

:compose_ready
rem Giai ma .env.enc neu chua co .env.
if exist .env goto :env_ready
if not exist .env.enc (
  echo Chua co .env hoac .env.enc.
  echo Hay tao .env tu .env.example va dien cau hinh truoc khi chay.
  goto :fail
)
call :unlock
if errorlevel 1 goto :fail

:env_ready
if not exist .env (
  echo Khong tao duoc .env.
  goto :fail
)

echo [1/3] Khoi dong PostgreSQL va kiem tra database...
call %COMPOSE% -p datn up -d --wait --wait-timeout 600 postgres
if errorlevel 1 (
  echo Khong khoi dong duoc PostgreSQL.
  goto :fail
)
for /f "delims=" %%u in ('call %COMPOSE% -p datn exec -T postgres printenv POSTGRES_USER') do set "DATN_DB_USER=%%u"
if not defined DATN_DB_USER (
  echo Khong doc duoc POSTGRES_USER tu container.
  goto :fail
)
call %COMPOSE% -p datn exec -T postgres psql -v ON_ERROR_STOP=1 -U "%DATN_DB_USER%" -d postgres < docker\postgres\ensure-notification-db.sql
if errorlevel 1 (
  echo Loi khi kiem tra database notification.
  goto :fail
)

echo [2/3] Build va khoi dong toan bo he thong...
call %COMPOSE% -p datn up -d --build --wait --wait-timeout 600
if errorlevel 1 (
  echo Build hoac khoi dong that bai. Xem log bang: %COMPOSE% -p datn logs
  goto :fail
)

echo [3/3] Nap du lieu demo...
where py >nul 2>&1
if not errorlevel 1 (
  py -3 scripts\seed_demo.py
) else (
  where python >nul 2>&1
  if errorlevel 1 (
    echo Can Python 3 de nap du lieu demo. Cai Python 3 roi chay lai start.bat.
    goto :fail
  )
  python scripts\seed_demo.py
)
if errorlevel 1 (
  echo Nap du lieu demo that bai. Kiem tra tai khoan admin bootstrap trong .env va log.
  goto :fail
)

echo ==========================================
echo  Frontend:    http://localhost
echo  API Gateway: http://localhost:8080
echo  Eureka:      http://localhost:8761
echo  RabbitMQ UI: http://localhost:15673
echo.
echo  Demo teacher: gv.toan@examini.demo
echo  Demo student: hs01@examini.demo
echo  Mat khau demo: xem muc Du lieu demo trong README.md
echo  Admin: thong tin AUTH_BOOTSTRAP trong .env
echo ==========================================
pause
exit /b 0

:unlock
set "OSSL=openssl"
where openssl >nul 2>&1 || set "OSSL=%ProgramFiles%\Git\usr\bin\openssl.exe"
if not exist "%OSSL%" (
  where "%OSSL%" >nul 2>&1
  if errorlevel 1 (
    echo Khong tim thay OpenSSL. Cai Git for Windows hoac OpenSSL roi thu lai.
    exit /b 1
  )
)
if exist .env.key (
  "%OSSL%" enc -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -a -A -d -in .env.enc -out .env -pass file:.env.key
) else (
  echo Nhap mat khau giai ma khoa EXAMINI:
  "%OSSL%" enc -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -a -A -d -in .env.enc -out .env
)
if errorlevel 1 (
  del .env 2>nul
  echo Sai mat khau hoac khong giai ma duoc .env.enc.
  exit /b 1
)
echo Da giai ma .env
exit /b 0

:fail
pause
exit /b 1
