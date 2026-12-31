from pathlib import Path
import os
import shutil

PROJECT_ROOT = Path(__file__).parent.parent.parent
ALTI_HOME = Path(os.getenv("ALTI_HOME", PROJECT_ROOT / "alti_home"))
BIN = PROJECT_ROOT / "bin"


def bot_server_command() -> list[str]:
    """
    How to start the bot server: `bin/bot_server` (linked by `just setup-from-src`), or on Windows, where that is
    a symlink to a shell script, java on the distribution's lib/ directly. BOT_SERVER_LIB overrides the lib directory
    (default java_dist/BotServer-*/lib); JAVA_HOME picks the java.
    """
    if os.name != "nt":
        return [str(BIN / "bot_server")]
    lib = os.getenv("BOT_SERVER_LIB")
    if lib is None:
        found = sorted(PROJECT_ROOT.glob("java_dist/BotServer-*/lib"))
        if not found:
            raise FileNotFoundError("no java_dist/BotServer-*/lib; set BOT_SERVER_LIB to the bot server's lib directory")
        lib = str(found[-1])
    java_home = os.getenv("JAVA_HOME")
    java = str(Path(java_home) / "bin" / "java.exe") if java_home else shutil.which("java") or "java"
    return [java, "-cp", str(Path(lib) / "*"), "botserver.Main"]
