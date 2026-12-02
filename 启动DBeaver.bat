@echo off
chcp 65001 >nul
echo ============================================
echo   行走中国 - DBeaver 数据库可视化工具
echo ============================================
echo.
echo  正在启动 DBeaver...
echo  首次打开后，按下方信息新建 MySQL 连接即可
echo.
echo  ┌────────────────────────────────────┐
echo  │  Server Host  : 127.0.0.1          │
echo  │  Port         : 3307               │
echo  │  Database     : walkchina          │
echo  │  User         : walkchina          │
echo  │  Password     : walkchina123       │
echo  └────────────────────────────────────┘
echo.
start "" "%~dp0tools\dbeaver\dbeaver\dbeaver.exe"
