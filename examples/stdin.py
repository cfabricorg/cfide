# Compiled for the Linux guest. Enter text, then Ctrl+D on an empty line.
# The pinned compiler supports open/read, but not Python input().
print("Enter text, then EOF (Ctrl+D):")
with open("/dev/stdin", "r") as source:
    text = source.read()
    print("You typed:")
    print(text)
