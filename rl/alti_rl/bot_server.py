from contextlib import AbstractContextManager
from google.protobuf.internal.decoder import _DecodeVarint  # type: ignore
from google.protobuf.internal.encoder import _VarintBytes  # type: ignore
from io import BufferedWriter, BufferedReader
from pathlib import Path
import os
from loguru import logger
import subprocess
import threading
import uuid

from .proto.command_pb2 import Cmd
from .proto.map_geometry_pb2 import MapGeometry
from .proto.update_pb2 import Update
from .server_config import ServerConfig
from .paths import BIN, ALTI_HOME, bot_server_command

WINDOWS = os.name == "nt"
PIPE_ACCESS_OUTBOUND = 2  # not exported by _winapi


def ensure_fifo(path: Path):
    if os.path.exists(path):
        os.remove(path)
    os.mkfifo(path)


class _WindowsPipes:
    r"""
    Windows has no FIFOs, but the server opens `$SERVER_RUNTIME/command` and `$SERVER_RUNTIME/update` as plain files,
    and a named pipe path works for that: with SERVER_RUNTIME=\\.\pipe\alti-<id> it opens the pipes
    \\.\pipe\alti-<id>\command and ...\update, which we create here.
    """

    def __init__(self, name: str):
        import _winapi

        self.base = rf"\\.\pipe\alti-{name}"
        size = 1 << 16
        mode = _winapi.PIPE_WAIT  # byte stream (PIPE_TYPE_BYTE and PIPE_READMODE_BYTE are 0)
        self.handles = {
            "command": _winapi.CreateNamedPipe(self.base + r"\command", PIPE_ACCESS_OUTBOUND, mode, 1, size, size, 0, _winapi.NULL),
            "update": _winapi.CreateNamedPipe(self.base + r"\update", _winapi.PIPE_ACCESS_INBOUND, mode, 1, size, size, 0, _winapi.NULL),
        }

    def connect(self, process: subprocess.Popen):
        """Wait for the server to open both pipes, in the order it opens them. Raises if it exits first."""
        import _winapi
        import msvcrt

        files = {}
        for key, mode in (("command", "wb"), ("update", "rb")):
            handle = self.handles[key]
            done = threading.Event()

            def unblock_if_server_dies(key=key):
                while not done.wait(0.2):
                    if process.poll() is not None:
                        # open our own pipe to release ConnectNamedPipe
                        access = _winapi.GENERIC_READ if key == "command" else _winapi.GENERIC_WRITE
                        try:
                            _winapi.CloseHandle(_winapi.CreateFile(self.base + "\\" + key, access, 0, _winapi.NULL, _winapi.OPEN_EXISTING, 0, _winapi.NULL))
                        except OSError:
                            pass
                        return

            watchdog = threading.Thread(target=unblock_if_server_dies, daemon=True)
            watchdog.start()
            try:
                _winapi.ConnectNamedPipe(handle, False)
            except OSError as e:
                if e.winerror != _winapi.ERROR_PIPE_CONNECTED:  # ERROR_PIPE_CONNECTED: the server opened it before we waited
                    raise
            finally:
                done.set()
            if process.poll() is not None:
                raise RuntimeError(f"bot server exited with code {process.returncode} before opening its pipes")
            files[key] = os.fdopen(msvcrt.open_osfhandle(handle, 0), mode)
        return files["command"], files["update"]


class BotServer:
    command_pipe: BufferedWriter
    update_pipe: BufferedReader
    runtime_path: Path

    map_geometry: MapGeometry

    def __init__(self, config: ServerConfig):
        self.alti_home = ALTI_HOME
        run_id = str(uuid.uuid1())
        self.runtime_path = self.alti_home / "run" / run_id

        logger.info(f"Creating runtime directory at {self.runtime_path}")
        self.runtime_path.mkdir(parents=True, exist_ok=True)
        config.write(self.runtime_path / "config.xml")
        command_path = self.runtime_path / "command"
        update_path = self.runtime_path / "update"
        if WINDOWS:
            pipes = _WindowsPipes(run_id)
            server_runtime = pipes.base
        else:
            for p in [command_path, update_path]:
                ensure_fifo(p)
            server_runtime = str(self.runtime_path)

        log_path = self.runtime_path / "log"
        with open(log_path, "w") as log:
            self.process = subprocess.Popen(
                bot_server_command(),
                stdout=log,
                stderr=log,
                env={
                    **os.environ,
                    "ALTI_HOME": str(self.alti_home),
                    "SERVER_RUNTIME": server_runtime,
                    "SERVER_CONFIG": str(self.runtime_path / "config.xml"),
                },
            )

        logger.info(f"Server started with PID {self.process.pid}")
        with open(self.runtime_path / "pid", "w") as pid_file:
            pid_file.write(str(self.process.pid))

        if WINDOWS:
            self.command_pipe, self.update_pipe = pipes.connect(self.process)
        else:
            self.command_pipe = open(command_path, "wb")
            self.update_pipe = open(update_path, "rb")
        map_load = self._read_update()
        self.read_map_load(map_load)
        logger.info("Map loaded, server is ready to receive commands")

    def update(self, cmd: Cmd) -> Update:
        self._write_command(cmd)
        return self._read_update()

    def _write_command(self, cmd: Cmd):
        serialized = cmd.SerializeToString()
        self.command_pipe.write(_VarintBytes(len(serialized)))
        self.command_pipe.write(serialized)
        self.command_pipe.flush()

    def _read_update(self) -> Update:
        buf = bytearray()
        while True:
            byte = self.update_pipe.read(1)
            buf.extend(byte)
            try:
                size, pos = _DecodeVarint(buf, 0)
                break
            except IndexError:
                continue

        message_buf = self.update_pipe.read(size)
        if len(message_buf) != size:
            raise IOError("Incomplete message read")

        update = Update()
        update.ParseFromString(message_buf)
        return update

    def read_map_load(self, up: Update):
        for event in up.events:
            if event.HasField("map_load"):
                self.map_geometry = event.map_load.map

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        logger.info("Shutting down server")
        cmd = Cmd()
        cmd.shutdown = True
        self._write_command(cmd)
        self.process.wait(timeout=1)

        self.command_pipe.close()
        self.update_pipe.close()
