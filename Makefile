# works with gcc on linux and mingw-w64 on windows (use mingw32-make there)

CC      = gcc
CFLAGS  = -O3 -march=native -fopenmp -Wall -Wextra -Wno-unused-parameter -std=gnu11
LDFLAGS = -fopenmp -lm

ifeq ($(OS),Windows_NT)
  EXE = .exe
endif

# mingw32-make uses sh if it finds one in PATH (git bash), cmd.exe otherwise
ifeq ($(findstring sh,$(notdir $(SHELL))),)
  MKDIR = if not exist build mkdir build
  RM    = del /q
  RMDIR = if exist build rmdir /s /q build
else
  MKDIR = mkdir -p build
  RM    = rm -f
  RMDIR = rm -rf build
endif

OBJ  = build/image.o build/filters.o build/conv.o
BINS = bench$(EXE) batch$(EXE) demo$(EXE)

all: build $(BINS)

build:
	$(MKDIR)

# stb is huge, compile it without -Wall noise
build/image.o: src/image.c src/image.h
	$(CC) -O2 -fopenmp -std=gnu11 -c $< -o $@

build/%.o: src/%.c src/*.h
	$(CC) $(CFLAGS) -c $< -o $@

bench$(EXE): src/bench.c $(OBJ)
	$(CC) $(CFLAGS) $^ -o $@ $(LDFLAGS)

batch$(EXE): src/batch.c $(OBJ)
	$(CC) $(CFLAGS) $^ -o $@ $(LDFLAGS)

demo$(EXE): src/demo.c $(OBJ)
	$(CC) $(CFLAGS) $^ -o $@ $(LDFLAGS)

clean:
	$(RMDIR)
	$(RM) $(BINS)

.PHONY: all clean
