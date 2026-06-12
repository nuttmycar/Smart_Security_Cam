@echo off
echo ========================================
echo  Adding Firewall Rule for port 7681
echo  SSC Alarm Server (Hikvision Callback)
echo ========================================
netsh advfirewall firewall add rule name="SSC Alarm Server 7681" dir=in action=allow protocol=TCP localport=7681
echo.
echo Verifying rule...
netsh advfirewall firewall show rule name="SSC Alarm Server 7681"
echo.
echo ========================================
echo  DONE! Now go to camera and click Test
echo  in Alarm Server settings.
echo ========================================
pause
