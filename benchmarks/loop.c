#include <stdio.h>

int main(void) {
  double i = 0;
  double total = 0;
  while (i < 1000000) {
    total = total + i;
    i = i + 1;
  }
  printf("%s\n", total == 499999500000.0 ? "true" : "false");
  return 0;
}
