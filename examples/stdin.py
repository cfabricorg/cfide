try:
    name = input("Name? ")
    print("Hello", name)
except EOFError:
    print("EOF")
