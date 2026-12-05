#include <stdio.h>

static double fib(double n) {
  if (n <= 1) return n;
  return fib(n - 1) + fib(n - 2);
}

int main(void) {
  printf("%g\n", fib(20));
  return 0;
}
