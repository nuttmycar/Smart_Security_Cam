"""
Hikvision Device Network SDK — ctypes wrapper.

Usage:
  Place the appropriate SDK DLL/SO files in sdk-bridge/sdk/:
    Windows:  HCNetSDK.dll  (+ HCCore.dll, StreamTransClient.dll, etc.)
    Linux:    libhcnetsdk.so (+ libhccore.so, etc.)

  Set HIKVISION_SDK_PATH in .env to the absolute path of the sdk/ folder.

IMPORTANT: Download the SDK from Hikvision's partner portal.
  URL: https://www.hikvision.com/en/support/download/sdk/
  This repo ships WITHOUT the SDK binary — you must add it manually.
"""

import ctypes
import ctypes.util
import os
import platform
import struct
import threading
from dotenv import load_dotenv

load_dotenv()

SDK_PATH = os.getenv('HIKVISION_SDK_PATH', '/app/sdk')

# ---------- Load SDK ----------
def _load_sdk():
    system = platform.system()
    if system == 'Windows':
        lib_name = os.path.join(SDK_PATH, 'HCNetSDK.dll')
    else:
        lib_name = os.path.join(SDK_PATH, 'libhcnetsdk.so')

    if not os.path.exists(lib_name):
        raise FileNotFoundError(
            f'Hikvision SDK not found at {lib_name}.\n'
            'Download from https://www.hikvision.com/en/support/download/sdk/ '
            'and place files in sdk-bridge/sdk/'
        )
    return ctypes.CDLL(lib_name)

# ---------- SDK Structures (NET_DVR_DEVICEINFO_V40) ----------
class NET_DVR_DEVICEINFO_V40(ctypes.Structure):
    _fields_ = [
        ('sSerialNumber', ctypes.c_byte * 48),
        ('byAlarmInPortNum', ctypes.c_byte),
        ('byAlarmOutPortNum', ctypes.c_byte),
        ('byDiskNum', ctypes.c_byte),
        ('byDVRType', ctypes.c_byte),
        ('byChanNum', ctypes.c_byte),
        ('byStartChan', ctypes.c_byte),
        ('byAudioChanNum', ctypes.c_byte),
        ('byIPChanNum', ctypes.c_byte),
        ('byZeroChanNum', ctypes.c_byte),
        ('byMainProto', ctypes.c_byte),
        ('bySubProto', ctypes.c_byte),
        ('bySupport', ctypes.c_byte),
        ('bySupport1', ctypes.c_byte),
        ('bySupport2', ctypes.c_byte),
        ('wDevType', ctypes.c_uint16),
        ('bySupport3', ctypes.c_byte),
        ('byMultiStreamProto', ctypes.c_byte),
        ('byStartDChan', ctypes.c_byte),
        ('byStartDTalkChan', ctypes.c_byte),
        ('byHighDChanNum', ctypes.c_byte),
        ('bySupport4', ctypes.c_byte),
        ('byLanguageType', ctypes.c_byte),
        ('byVoiceInChanNum', ctypes.c_byte),
        ('byStartVoiceInChanNo', ctypes.c_byte),
        ('byRes3', ctypes.c_byte * 2),
        ('byMirrorChanNum', ctypes.c_byte),
        ('wStartMirrorChanNo', ctypes.c_uint16),
        ('byRes2', ctypes.c_byte),
    ]

# ---------- Callback type ----------
MSDK_CALLBACK = ctypes.CFUNCTYPE(
    None,
    ctypes.c_long,    # lCommand
    ctypes.c_void_p,  # lpAlarmer (NET_DVR_ALARMER*)
    ctypes.c_char_p,  # pAlarmInfo
    ctypes.c_uint32,  # dwBufLen
    ctypes.c_void_p,  # pUser
)

# ---------- HikSDK class ----------
class HikSDK:
    def __init__(self):
        self._sdk = _load_sdk()
        self._sdk.NET_DVR_Init()
        self._sdk.NET_DVR_SetConnectTime(2000, 1)
        self._sdk.NET_DVR_SetReconnect(10000, True)
        self._handles = {}          # camera_id -> login_handle
        self._arm_handles = {}      # camera_id -> arm_handle
        self._callbacks = {}        # keep refs so GC doesn't collect them
        self._lock = threading.Lock()
        print('[SDK] Initialized')

    def login(self, camera_id: int, ip: str, port: int, username: str, password: str) -> bool:
        device_info = NET_DVR_DEVICEINFO_V40()
        error_no = ctypes.c_uint32(0)
        login_info = (ctypes.c_char * 256)()

        handle = self._sdk.NET_DVR_Login_V40(
            ip.encode(), port,
            username.encode(), password.encode(),
            ctypes.byref(device_info), ctypes.byref(error_no)
        )
        if handle < 0:
            print(f'[SDK] Login failed for camera {camera_id}: error {error_no.value}')
            return False
        with self._lock:
            self._handles[camera_id] = handle
        print(f'[SDK] Logged in: camera_id={camera_id}  handle={handle}')
        return True

    def arm(self, camera_id: int, callback_fn) -> bool:
        with self._lock:
            handle = self._handles.get(camera_id)
        if handle is None:
            print(f'[SDK] Not logged in: camera_id={camera_id}')
            return False

        cb = MSDK_CALLBACK(callback_fn)
        self._callbacks[camera_id] = cb  # prevent GC

        result = self._sdk.NET_DVR_SetDVRMessageCallBack_V31(cb, None)
        if not result:
            print(f'[SDK] SetCallback failed: camera_id={camera_id}')
            return False

        alarm_param = (ctypes.c_byte * 100)()
        arm_handle = self._sdk.NET_DVR_SetupAlarmChan_V41(handle, ctypes.byref(alarm_param))
        if arm_handle < 0:
            print(f'[SDK] Arming failed: camera_id={camera_id}')
            return False

        with self._lock:
            self._arm_handles[camera_id] = arm_handle
        print(f'[SDK] Armed: camera_id={camera_id}')
        return True

    def logout(self, camera_id: int):
        with self._lock:
            arm_h = self._arm_handles.pop(camera_id, None)
            login_h = self._handles.pop(camera_id, None)
        if arm_h is not None:
            self._sdk.NET_DVR_CloseAlarmChan_V30(arm_h)
        if login_h is not None:
            self._sdk.NET_DVR_Logout(login_h)
        print(f'[SDK] Logged out: camera_id={camera_id}')

    def cleanup(self):
        for cam_id in list(self._handles.keys()):
            self.logout(cam_id)
        self._sdk.NET_DVR_Cleanup()
        print('[SDK] Cleanup done')
