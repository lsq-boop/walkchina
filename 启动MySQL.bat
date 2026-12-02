@echo off
chcp 65001 >nul
echo ============================================
echo   行走中国 - 启动 MySQL 数据库 (端口 3307)
echo ============================================
echo.
cd /d "%~dp0tools\mysql-8.0.42-winx64"
echo 正在启动 MySQL 服务，请勿关闭此窗口...
echo.
"%~dp0tools\mysql-8.0.42-winx64\bin\mysqld.exe" --basedir="%~dp0tools\mysql-8.0.42-winx64" --datadir="%~dp0tools\mysql-8.0.42-winx64\mysqldata" --port=3307 --bind-address=127.0.0.1 --console
pause
