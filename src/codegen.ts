import type { Diagnostic } from "./diagnostics";
import { diagnostic } from "./diagnostics";
import { freeIdentifiers } from "./captures";
import {
  inferType,
  substitute,
  typeToString,
  type EnumType,
  type InterfaceType,
  type Type,
} from "./checker";
import type {
  ArrowFunction,
  BlockStatement,
  EnumDeclaration,
  Expression,
  ForEachStatement,
  FunctionDeclaration,
  IfStatement,
  InterfaceDeclaration,
  LetStatement,
  MatchArm,
  MatchExpression,
  Pattern,
  Program,
  Statement,
  WhileStatement,
} from "./ast";

export interface CodegenResult {
  code: string;
  diagnostics: Diagnostic[];
}

const ERROR_TYPE: Type = { kind: "error" };

/** Small line-oriented buffer that handles indentation. */
class Writer {
  private readonly lines: string[] = [];

  line(text = "", depth = 0): void {
    this.lines.push(`${"  ".repeat(depth)}${text}`);
  }

  toString(): string {
    return `${this.lines.join("\n")}\n`;
  }
}

const PRELUDE: string[] = [
  "#include <stdbool.h>",
  "#include <stdio.h>",
  "#include <stdlib.h>",
  "#include <string.h>",
  "#include <math.h>",
  "#include <ctype.h>",
  "#include <stdint.h>",
  "#include <regex.h>",
  "#include <stdatomic.h>",
  "#include <pthread.h>",
  "#include <time.h>",
  "#include <sys/socket.h>",
  "#include <netinet/in.h>",
  "#include <arpa/inet.h>",
  "#include <unistd.h>",
  "#include <sys/wait.h>",
  "#include <signal.h>",
  "#include <dirent.h>",
  "#include <sys/stat.h>",
  "",
  'static void vela_print_number(double value) { if (fmod(value, 1.0) == 0.0 && value > -1e15 && value < 1e15) { printf("%.0f\\n", value); } else { printf("%g\\n", value); } }',
  'static void vela_print_string(const char *value) { printf("%s\\n", value); }',
  'static void vela_print_bool(bool value) { printf("%s\\n", value ? "true" : "false"); }',
  'static void vela_eprint(const char *value) { fprintf(stderr, "%s\\n", value); }',
  'static const char *vela_read_file(const char *path) {',
  '  FILE *file = fopen(path, "rb");',
  '  if (!file) return "";',
  '  fseek(file, 0, SEEK_END);',
  "  long size = ftell(file);",
  "  fseek(file, 0, SEEK_SET);",
  "  char *buffer = malloc((size_t)size + 1);",
  '  if (!buffer) { fclose(file); return ""; }',
  "  size_t read = fread(buffer, 1, (size_t)size, file);",
  "  buffer[read] = 0;",
  "  fclose(file);",
  "  return buffer;",
  "}",
  'static bool vela_write_file(const char *path, const char *content) {',
  '  FILE *file = fopen(path, "wb");',
  "  if (!file) return false;",
  "  bool ok = fputs(content, file) >= 0;",
  "  fclose(file);",
  "  return ok;",
  "}",
  'static bool vela_file_exists(const char *path) {',
  '  FILE *file = fopen(path, "rb");',
  "  if (!file) return false;",
  "  fclose(file);",
  "  return true;",
  "}",
  "static bool vela_is_dir(const char *path) {",
  "  struct stat info;",
  "  if (stat(path, &info) != 0) return false;",
  "  return S_ISDIR(info.st_mode);",
  "}",
  'static const char *vela_read_line(void) {',
  "  static char buffer[4096];",
  "  if (!fgets(buffer, sizeof buffer, stdin)) return \"\";",
  "  size_t len = strlen(buffer);",
  '  while (len > 0 && (buffer[len - 1] == \'\\n\' || buffer[len - 1] == \'\\r\')) buffer[--len] = 0;',
  "  return buffer;",
  "}",
  "static const char *vela_read_all(void) {",
  "  size_t capacity = 4096, length = 0;",
  "  char *buffer = malloc(capacity);",
  "  size_t read = 0;",
  "  while ((read = fread(buffer + length, 1, capacity - length - 1, stdin)) > 0) {",
  "    length += read;",
  "    if (length + 1 >= capacity) { capacity *= 2; buffer = realloc(buffer, capacity); }",
  "  }",
  "  buffer[length] = 0;",
  "  return buffer;",
  "}",
  "static void vela_write(const char *text) { fputs(text, stdout); }",
  "static void vela_write_err(const char *text) { fputs(text, stderr); }",
  "static void vela_flush(void) { fflush(stdout); fflush(stderr); }",
  "static int vela_argc;",
  "static char **vela_argv;",
  "static int vela_arg_count(void) { return vela_argc; }",
  'static const char *vela_arg(double index) { int i = (int)index; return i >= 0 && i < vela_argc ? vela_argv[i] : ""; }',
  "static double vela_now(void) { struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1000000.0; }",
  "static void vela_sleep(double ms) { struct timespec ts; ts.tv_sec = (time_t)(ms / 1000.0); ts.tv_nsec = (long)((ms - (double)ts.tv_sec * 1000.0) * 1000000.0); nanosleep(&ts, NULL); }",
  "static int vela_tcp_listen(int port) {",
  "  int fd = socket(AF_INET, SOCK_STREAM, 0);",
  "  if (fd < 0) return -1;",
  "  int yes = 1;",
  "  setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof yes);",
  "  struct sockaddr_in addr;",
  "  memset(&addr, 0, sizeof addr);",
  "  addr.sin_family = AF_INET;",
  "  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);",
  "  addr.sin_port = htons((uint16_t)port);",
  "  if (bind(fd, (struct sockaddr *)&addr, sizeof addr) != 0) { close(fd); return -1; }",
  "  if (listen(fd, 16) != 0) { close(fd); return -1; }",
  "  return fd;",
  "}",
  "static int vela_tcp_connect(int port) {",
  "  int fd = socket(AF_INET, SOCK_STREAM, 0);",
  "  if (fd < 0) return -1;",
  "  struct sockaddr_in addr;",
  "  memset(&addr, 0, sizeof addr);",
  "  addr.sin_family = AF_INET;",
  "  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);",
  "  addr.sin_port = htons((uint16_t)port);",
  "  if (connect(fd, (struct sockaddr *)&addr, sizeof addr) != 0) { close(fd); return -1; }",
  "  return fd;",
  "}",
  "static int vela_tcp_accept(int fd) { return accept(fd, NULL, NULL); }",
  'static bool vela_tcp_send(int fd, const char *message) { return send(fd, message, strlen(message), 0) >= 0; }',
  "static const char *vela_tcp_receive(int fd) {",
  "  static char buffer[4096];",
  "  ssize_t n = recv(fd, buffer, sizeof buffer - 1, 0);",
  '  if (n <= 0) return "";',
  "  buffer[n] = 0;",
  "  return buffer;",
  "}",
  "static void vela_tcp_close(int fd) { close(fd); }",
  "static int vela_process_spawn(const char *command) {",
  "  pid_t pid = fork();",
  '  if (pid == 0) { execl("/bin/sh", "sh", "-c", command, (char *)NULL); _exit(127); }',
  "  return (int)pid;",
  "}",
  "static double vela_process_wait(int pid) {",
  "  int status = 0;",
  "  if (waitpid((pid_t)pid, &status, 0) < 0) return -1;",
  "  if (WIFEXITED(status)) return WEXITSTATUS(status);",
  "  if (WIFSIGNALED(status)) return 128 + WTERMSIG(status);",
  "  return -1;",
  "}",
  "static bool vela_process_kill(int pid) { return kill((pid_t)pid, SIGTERM) == 0; }",
  "static double vela_string_length(const char *value) { return (double)strlen(value); }",
  "static const char *vela_substring(const char *value, double start, double length) {",
  "  size_t size = strlen(value);",
  "  size_t begin = start < 0 ? 0 : (size_t)start;",
  "  if (begin > size) begin = size;",
  "  size_t count = length < 0 ? 0 : (size_t)length;",
  "  if (begin + count > size) count = size - begin;",
  "  char *out = malloc(count + 1);",
  "  memcpy(out, value + begin, count);",
  "  out[count] = 0;",
  "  return out;",
  "}",
  "static double vela_find(const char *value, const char *needle) {",
  "  const char *found = strstr(value, needle);",
  "  return found ? (double)(found - value) : -1;",
  "}",
  "static const char *vela_trim(const char *value) {",
  "  while (*value == ' ' || *value == '\\t' || *value == '\\n' || *value == '\\r') value++;",
  "  const char *end = value + strlen(value);",
  "  while (end > value && (end[-1] == ' ' || end[-1] == '\\t' || end[-1] == '\\n' || end[-1] == '\\r')) end--;",
  "  size_t count = (size_t)(end - value);",
  "  char *out = malloc(count + 1);",
  "  memcpy(out, value, count);",
  "  out[count] = 0;",
  "  return out;",
  "}",
  "static bool vela_string_contains(const char *text, const char *needle) { return strstr(text, needle) != NULL; }",
  "static bool vela_string_starts_with(const char *text, const char *prefix) { return strncmp(text, prefix, strlen(prefix)) == 0; }",
  "static bool vela_string_ends_with(const char *text, const char *suffix) {",
  "  size_t textLength = strlen(text);",
  "  size_t suffixLength = strlen(suffix);",
  "  if (suffixLength > textLength) return false;",
  "  return strcmp(text + textLength - suffixLength, suffix) == 0;",
  "}",
  "static const char *vela_string_replace(const char *text, const char *from, const char *to) {",
  "  size_t fromLength = strlen(from);",
  "  if (fromLength == 0) return text;",
  "  size_t toLength = strlen(to);",
  "  size_t count = 0;",
  "  const char *cursor = text;",
  "  const char *hit;",
  "  while ((hit = strstr(cursor, from)) != NULL) { count++; cursor = hit + fromLength; }",
  "  size_t size = strlen(text) + count * toLength - count * fromLength;",
  "  char *out = malloc(size + 1);",
  "  char *write = out;",
  "  cursor = text;",
  "  while ((hit = strstr(cursor, from)) != NULL) {",
  "    size_t chunk = (size_t)(hit - cursor);",
  "    memcpy(write, cursor, chunk);",
  "    write += chunk;",
  "    memcpy(write, to, toLength);",
  "    write += toLength;",
  "    cursor = hit + fromLength;",
  "  }",
  "  strcpy(write, cursor);",
  "  return out;",
  "}",
  "static const char *vela_uppercase(const char *value) {",
  "  size_t length = strlen(value);",
  "  char *out = malloc(length + 1);",
  "  for (size_t i = 0; i < length; i++) out[i] = (char)toupper((unsigned char)value[i]);",
  "  out[length] = 0;",
  "  return out;",
  "}",
  "static const char *vela_string_slice(const char *text, double start, double end) {",
  "  size_t length = strlen(text);",
  "  size_t begin = start < 0 ? 0 : (size_t)start;",
  "  if (begin > length) begin = length;",
  "  size_t finish = end < 0 ? 0 : (size_t)end;",
  "  if (finish > length) finish = length;",
  "  if (finish < begin) finish = begin;",
  "  return vela_substring(text, (double)begin, (double)(finish - begin));",
  "}",
  "static double vela_parse_int(const char *value) { return (double)strtol(value, NULL, 10); }",
  "static double vela_parse_float(const char *value) { return strtod(value, NULL); }",
  "static double vela_math_abs(double value) { return fabs(value); }",
  "static double vela_math_min(double a, double b) { return a < b ? a : b; }",
  "static double vela_math_max(double a, double b) { return a > b ? a : b; }",
  "static double vela_math_floor(double value) { return floor(value); }",
  "static double vela_math_ceil(double value) { return ceil(value); }",
  "static double vela_math_round(double value) { return round(value); }",
  "static double vela_math_sqrt(double value) { return sqrt(value); }",
  "static double vela_math_pow(double base, double exponent) { return pow(base, exponent); }",
  "static double vela_math_random(void) { return (double)rand() / (double)RAND_MAX; }",
  "typedef struct { uint32_t state[8]; uint64_t bitlen; unsigned char data[64]; size_t datalen; } VelaSha256;",
  "static uint32_t vela_sha_rotr(uint32_t x, uint32_t n) { return (x >> n) | (x << (32 - n)); }",
  "static void vela_sha_transform(VelaSha256 *ctx, const unsigned char data[]) {",
  "  uint32_t m[64];",
  "  for (int i = 0, j = 0; i < 16; ++i, j += 4) m[i] = ((uint32_t)data[j] << 24) | ((uint32_t)data[j + 1] << 16) | ((uint32_t)data[j + 2] << 8) | ((uint32_t)data[j + 3]);",
  "  for (int i = 16; i < 64; ++i) { uint32_t s0 = vela_sha_rotr(m[i - 15], 7) ^ vela_sha_rotr(m[i - 15], 18) ^ (m[i - 15] >> 3); uint32_t s1 = vela_sha_rotr(m[i - 2], 17) ^ vela_sha_rotr(m[i - 2], 19) ^ (m[i - 2] >> 10); m[i] = m[i - 16] + s0 + m[i - 7] + s1; }",
  "  uint32_t a = ctx->state[0], b = ctx->state[1], c = ctx->state[2], d = ctx->state[3], e = ctx->state[4], f = ctx->state[5], g = ctx->state[6], h = ctx->state[7];",
  "  static const uint32_t k[64] = { 0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2 };",
  "  for (int i = 0; i < 64; ++i) {",
  "    uint32_t s1 = vela_sha_rotr(e, 6) ^ vela_sha_rotr(e, 11) ^ vela_sha_rotr(e, 25);",
  "    uint32_t ch = (e & f) ^ (~e & g);",
  "    uint32_t temp1 = h + s1 + ch + k[i] + m[i];",
  "    uint32_t s0 = vela_sha_rotr(a, 2) ^ vela_sha_rotr(a, 13) ^ vela_sha_rotr(a, 22);",
  "    uint32_t maj = (a & b) ^ (a & c) ^ (b & c);",
  "    uint32_t temp2 = s0 + maj;",
  "    h = g; g = f; f = e; e = d + temp1; d = c; c = b; b = a; a = temp1 + temp2;",
  "  }",
  "  ctx->state[0] += a; ctx->state[1] += b; ctx->state[2] += c; ctx->state[3] += d;",
  "  ctx->state[4] += e; ctx->state[5] += f; ctx->state[6] += g; ctx->state[7] += h;",
  "}",
  "static void vela_sha_init(VelaSha256 *ctx) {",
  "  ctx->datalen = 0; ctx->bitlen = 0;",
  "  ctx->state[0] = 0x6a09e667; ctx->state[1] = 0xbb67ae85; ctx->state[2] = 0x3c6ef372; ctx->state[3] = 0xa54ff53a;",
  "  ctx->state[4] = 0x510e527f; ctx->state[5] = 0x9b05688c; ctx->state[6] = 0x1f83d9ab; ctx->state[7] = 0x5be0cd19;",
  "}",
  "static void vela_sha_update(VelaSha256 *ctx, const unsigned char *data, size_t len) {",
  "  for (size_t i = 0; i < len; ++i) {",
  "    ctx->data[ctx->datalen++] = data[i];",
  "    if (ctx->datalen == 64) { vela_sha_transform(ctx, ctx->data); ctx->bitlen += 512; ctx->datalen = 0; }",
  "  }",
  "}",
  "static void vela_sha_final(VelaSha256 *ctx, unsigned char hash[]) {",
  "  size_t i = ctx->datalen;",
  "  if (ctx->datalen < 56) { ctx->data[i++] = 0x80; while (i < 56) ctx->data[i++] = 0; }",
  "  else { ctx->data[i++] = 0x80; while (i < 64) ctx->data[i++] = 0; vela_sha_transform(ctx, ctx->data); memset(ctx->data, 0, 56); }",
  "  ctx->bitlen += ctx->datalen * 8;",
  "  for (int byte = 0; byte < 8; ++byte) ctx->data[63 - byte] = (unsigned char)(ctx->bitlen >> (byte * 8));",
  "  vela_sha_transform(ctx, ctx->data);",
  "  for (i = 0; i < 4; ++i) {",
  "    for (int s = 0; s < 8; ++s) hash[s * 4 + i] = (unsigned char)(ctx->state[s] >> (24 - i * 8));",
  "  }",
  "}",
  "static const char *vela_sha256(const char *text) {",
  "  VelaSha256 ctx;",
  "  vela_sha_init(&ctx);",
  "  vela_sha_update(&ctx, (const unsigned char *)text, strlen(text));",
  "  unsigned char hash[32];",
  "  vela_sha_final(&ctx, hash);",
  "  char *out = malloc(65);",
  "  for (int i = 0; i < 32; ++i) sprintf(out + i * 2, \"%02x\", hash[i]);",
  "  out[64] = 0;",
  "  return out;",
  "}",
  "static const char *vela_random_bytes(double count) {",
  "  long n = (long)count;",
  "  if (n < 0) n = 0;",
  "  char *out = malloc((size_t)n * 2 + 1);",
  "  FILE *file = fopen(\"/dev/urandom\", \"rb\");",
  "  unsigned char byte = 0;",
  "  for (long i = 0; i < n; ++i) {",
  "    if (file) { if (fread(&byte, 1, 1, file) != 1) byte = (unsigned char)rand(); }",
  "    else byte = (unsigned char)rand();",
  "    sprintf(out + i * 2, \"%02x\", byte);",
  "  }",
  "  if (file) fclose(file);",
  "  out[n * 2] = 0;",
  "  return out;",
  "}",
  "static void vela_panic(const char *message, const char *file, double line, double column) {",
  "  fprintf(stderr, \"panic: %s (%s:%g:%g)\\n\", message, file, line, column);",
  "  exit(101);",
  "}",
  "static bool vela_append_file(const char *path, const char *text) {",
  "  FILE *file = fopen(path, \"ab\");",
  "  if (!file) return false;",
  "  bool ok = fputs(text, file) >= 0;",
  "  fclose(file);",
  "  return ok;",
  "}",
  "static bool vela_mkdir(const char *path) { return mkdir(path, 0755) == 0; }",
  "static bool vela_remove(const char *path) { return remove(path) == 0; }",
  "static bool vela_rename(const char *from, const char *to) { return rename(from, to) == 0; }",
  "typedef struct VelaStat { bool exists; bool isDirectory; double size; double modified; } VelaStat;",
  "static VelaStat *vela_stat(const char *path) {",
  "  VelaStat *info = malloc(sizeof *info);",
  "  struct stat raw;",
  "  info->exists = stat(path, &raw) == 0;",
  "  info->isDirectory = info->exists && S_ISDIR(raw.st_mode);",
  "  info->size = info->exists ? (double)raw.st_size : 0;",
  "  info->modified = info->exists ? (double)raw.st_mtime : 0;",
  "  return info;",
  "}",
  "static bool vela_stat_exists(VelaStat *info) { return info ? info->exists : false; }",
  "static bool vela_stat_is_dir(VelaStat *info) { return info ? info->isDirectory : false; }",
  "static double vela_stat_size(VelaStat *info) { return info ? info->size : 0; }",
  "static double vela_stat_modified(VelaStat *info) { return info ? info->modified : 0; }",
  "typedef struct VelaRegex { regex_t compiled; bool valid; } VelaRegex;",
  "static VelaRegex *vela_regex_compile(const char *pattern) {",
  "  VelaRegex *regex = malloc(sizeof *regex);",
  "  regex->valid = regcomp(&regex->compiled, pattern, REG_EXTENDED) == 0;",
  "  return regex;",
  "}",
  "static bool vela_regex_valid(VelaRegex *regex) { return regex ? regex->valid : false; }",
  "static bool vela_regex_matches(VelaRegex *regex, const char *text) {",
  "  if (!regex || !regex->valid) return false;",
  "  return regexec(&regex->compiled, text, 0, NULL, 0) == 0;",
  "}",
  "static const char *vela_regex_find(VelaRegex *regex, const char *text) {",
  '  if (!regex || !regex->valid) return "";',
  "  regmatch_t match[1];",
  '  if (regexec(&regex->compiled, text, 1, match, 0) != 0) return "";',
  "  size_t length = (size_t)(match[0].rm_eo - match[0].rm_so);",
  "  char *out = malloc(length + 1);",
  "  memcpy(out, text + match[0].rm_so, length);",
  "  out[length] = 0;",
  "  return out;",
  "}",
  "static const char *vela_regex_replace(VelaRegex *regex, const char *text, const char *replacement) {",
  "  if (!regex || !regex->valid) return text;",
  "  size_t capacity = strlen(text) + 1;",
  "  size_t length = 0;",
  "  char *out = malloc(capacity);",
  "  const char *cursor = text;",
  "  regmatch_t match[1];",
  "  while (regexec(&regex->compiled, cursor, 1, match, 0) == 0) {",
  "    size_t span = (size_t)match[0].rm_so;",
  "    size_t replaceLength = strlen(replacement);",
  "    if (length + span + replaceLength + 1 > capacity) { capacity = (length + span + replaceLength + 1) * 2; out = realloc(out, capacity); }",
  "    memcpy(out + length, cursor, span);",
  "    length += span;",
  "    memcpy(out + length, replacement, replaceLength);",
  "    length += replaceLength;",
  "    cursor += match[0].rm_eo;",
  "    if (match[0].rm_eo == 0) break;",
  "  }",
  "  size_t rest = strlen(cursor);",
  "  if (length + rest + 1 > capacity) { capacity = length + rest + 1; out = realloc(out, capacity); }",
  "  memcpy(out + length, cursor, rest + 1);",
  "  return out;",
  "}",
  "static double vela_parse_number(const char *value) { return strtod(value, NULL); }",
  'static const char *vela_getenv(const char *name) { const char *value = getenv(name); return value ? value : ""; }',
  "static bool vela_setenv(const char *name, const char *value) { return setenv(name, value, 1) == 0; }",
  "static const char *vela_concat(const char *a, const char *b) {",
  "  size_t an = strlen(a), bn = strlen(b);",
  "  char *out = malloc(an + bn + 1);",
  "  memcpy(out, a, an);",
  "  memcpy(out + an, b, bn + 1);",
  "  return out;",
  "}",
  "static const char *vela_number_to_string(double value) {",
  "  char buffer[64];",
  "  if (fmod(value, 1.0) == 0.0 && value > -1e15 && value < 1e15) {",
  '    snprintf(buffer, sizeof buffer, "%.0f", value);',
  "  } else {",
  '    snprintf(buffer, sizeof buffer, "%g", value);',
  "  }",
  "  char *out = malloc(strlen(buffer) + 1);",
  "  strcpy(out, buffer);",
  "  return out;",
  "}",
  "static const char *vela_lowercase(const char *value) {",
  "  size_t length = strlen(value);",
  "  char *out = malloc(length + 1);",
  "  for (size_t i = 0; i < length; i++) out[i] = (char)tolower((unsigned char)value[i]);",
  "  out[length] = 0;",
  "  return out;",
  "}",
];

const PTY_BUILTINS: ReadonlySet<string> = new Set([
  "ptyOpen",
  "ptySpawn",
  "ptyRead",
  "ptyWrite",
  "ptyClose",
]);

const JSON_BUILTINS: ReadonlySet<string> = new Set([
  "parseJson",
  "stringifyJson",
  "jsonKind",
  "jsonGet",
  "jsonAt",
  "jsonLength",
  "jsonString",
  "jsonNumber",
  "jsonBool",
  "jsonText",
  "jsonNumberValue",
  "jsonBoolValue",
  "jsonNullValue",
  "jsonArrayValue",
  "jsonObjectValue",
  "jsonAppend",
  "jsonInsert",
]);

/** JSON tree, emitted only for programs that use json builtins. */
const JSON_PRELUDE: string[] = [
  "typedef enum { VELA_JSON_NULL, VELA_JSON_BOOL, VELA_JSON_NUMBER, VELA_JSON_STRING, VELA_JSON_ARRAY, VELA_JSON_OBJECT, VELA_JSON_ERROR } VelaJsonKind;",
  "typedef struct VelaJson VelaJson;",
  "struct VelaJson { VelaJsonKind kind; double number; bool boolean; char *text; VelaJson **items; char **keys; long length; long capacity; };",
  "static VelaJson *vela_json_make(VelaJsonKind kind) {",
  "  VelaJson *node = malloc(sizeof *node);",
  "  node->kind = kind;",
  "  node->number = 0;",
  "  node->boolean = false;",
  "  node->text = NULL;",
  "  node->items = NULL;",
  "  node->keys = NULL;",
  "  node->length = 0;",
  "  node->capacity = 0;",
  "  return node;",
  "}",
  "static VelaJson *vela_json_error(void) { return vela_json_make(VELA_JSON_ERROR); }",
  "static void vela_json_grow(VelaJson *node) {",
  "  if (node->length < node->capacity) return;",
  "  node->capacity = node->capacity == 0 ? 4 : node->capacity * 2;",
  "  node->items = realloc(node->items, sizeof(VelaJson *) * (size_t)node->capacity);",
  "  if (node->kind == VELA_JSON_OBJECT) node->keys = realloc(node->keys, sizeof(char *) * (size_t)node->capacity);",
  "}",
  "static void vela_json_put(VelaJson *object, char *key, VelaJson *value) {",
  "  vela_json_grow(object);",
  "  object->keys[object->length] = key;",
  "  object->items[object->length] = value;",
  "  object->length++;",
  "}",
  "static void vela_json_push(VelaJson *array, VelaJson *value) {",
  "  vela_json_grow(array);",
  "  array->items[array->length++] = value;",
  "}",
  "static const char *vela_json_skip(const char *cursor) { while (*cursor == ' ' || *cursor == '\\t' || *cursor == '\\n' || *cursor == '\\r') cursor++; return cursor; }",
  "static char *vela_json_parse_string(const char **cursor) {",
  "  const char *c = *cursor;",
  "  if (*c != '\"') return NULL;",
  "  c++;",
  "  size_t capacity = 16, length = 0;",
  "  char *out = malloc(capacity);",
  "  while (*c && *c != '\"') {",
  "    char ch = *c;",
  "    if (ch == '\\\\') {",
  "      c++;",
  "      char escape = *c;",
  "      if (escape == 'n') ch = '\\n';",
  "      else if (escape == 't') ch = '\\t';",
  "      else if (escape == 'r') ch = '\\r';",
  "      else ch = escape;",
  "      c++;",
  "    } else {",
  "      c++;",
  "    }",
  "    if (length + 1 >= capacity) { capacity *= 2; out = realloc(out, capacity); }",
  "    out[length++] = ch;",
  "  }",
  "  if (*c != '\"') { free(out); return NULL; }",
  "  c++;",
  "  out[length] = 0;",
  "  *cursor = c;",
  "  return out;",
  "}",
  "static VelaJson *vela_json_parse_value(const char **cursor) {",
  "  const char *c = vela_json_skip(*cursor);",
  "  if (*c == '{') {",
  "    VelaJson *object = vela_json_make(VELA_JSON_OBJECT);",
  "    c = vela_json_skip(c + 1);",
  "    while (*c && *c != '}') {",
  "      char *key = vela_json_parse_string(&c);",
  "      if (!key) return vela_json_error();",
  "      c = vela_json_skip(c);",
  "      if (*c != ':') return vela_json_error();",
  "      c = vela_json_skip(c + 1);",
  "      VelaJson *value = vela_json_parse_value(&c);",
  "      vela_json_put(object, key, value);",
  "      c = vela_json_skip(c);",
  "      if (*c == ',') c = vela_json_skip(c + 1);",
  "    }",
  "    if (*c != '}') return vela_json_error();",
  "    *cursor = c + 1;",
  "    return object;",
  "  }",
  "  if (*c == '[') {",
  "    VelaJson *array = vela_json_make(VELA_JSON_ARRAY);",
  "    c = vela_json_skip(c + 1);",
  "    while (*c && *c != ']') {",
  "      VelaJson *value = vela_json_parse_value(&c);",
  "      vela_json_push(array, value);",
  "      c = vela_json_skip(c);",
  "      if (*c == ',') c = vela_json_skip(c + 1);",
  "    }",
  "    if (*c != ']') return vela_json_error();",
  "    *cursor = c + 1;",
  "    return array;",
  "  }",
  "  if (*c == '\"') {",
  "    char *text = vela_json_parse_string(&c);",
  "    if (!text) return vela_json_error();",
  "    VelaJson *node = vela_json_make(VELA_JSON_STRING);",
  "    node->text = text;",
  "    *cursor = c;",
  "    return node;",
  "  }",
  "  if (strncmp(c, \"true\", 4) == 0) { VelaJson *node = vela_json_make(VELA_JSON_BOOL); node->boolean = true; *cursor = c + 4; return node; }",
  "  if (strncmp(c, \"false\", 5) == 0) { VelaJson *node = vela_json_make(VELA_JSON_BOOL); node->boolean = false; *cursor = c + 5; return node; }",
  "  if (strncmp(c, \"null\", 4) == 0) { VelaJson *node = vela_json_make(VELA_JSON_NULL); *cursor = c + 4; return node; }",
  "  char *end = NULL;",
  "  double number = strtod(c, &end);",
  "  if (end == c) return vela_json_error();",
  "  VelaJson *node = vela_json_make(VELA_JSON_NUMBER);",
  "  node->number = number;",
  "  *cursor = end;",
  "  return node;",
  "}",
  "static VelaJson *vela_json_parse(const char *text) {",
  "  const char *cursor = text;",
  "  VelaJson *value = vela_json_parse_value(&cursor);",
  "  cursor = vela_json_skip(cursor);",
  "  if (*cursor != 0) return vela_json_error();",
  "  return value;",
  "}",
  "static const char *vela_json_kind(VelaJson *value) {",
  '  if (!value) return "error";',
  '  if (value->kind == VELA_JSON_NULL) return "null";',
  '  if (value->kind == VELA_JSON_BOOL) return "bool";',
  '  if (value->kind == VELA_JSON_NUMBER) return "number";',
  '  if (value->kind == VELA_JSON_STRING) return "string";',
  '  if (value->kind == VELA_JSON_ARRAY) return "array";',
  '  if (value->kind == VELA_JSON_OBJECT) return "object";',
  '  return "error";',
  "}",
  "static VelaJson *vela_json_get(VelaJson *value, const char *key) {",
  "  if (!value || value->kind != VELA_JSON_OBJECT) return vela_json_error();",
  "  for (long i = 0; i < value->length; i++) {",
  "    if (strcmp(value->keys[i], key) == 0) return value->items[i];",
  "  }",
  "  return vela_json_error();",
  "}",
  "static VelaJson *vela_json_at(VelaJson *value, double index) {",
  "  if (!value || value->kind != VELA_JSON_ARRAY) return vela_json_error();",
  "  long i = (long)index;",
  "  if (i < 0 || i >= value->length) return vela_json_error();",
  "  return value->items[i];",
  "}",
  "static double vela_json_length(VelaJson *value) {",
  "  if (!value) return 0;",
  "  if (value->kind != VELA_JSON_ARRAY && value->kind != VELA_JSON_OBJECT) return 0;",
  "  return (double)value->length;",
  "}",
  'static const char *vela_json_string(VelaJson *value) { return value && value->kind == VELA_JSON_STRING && value->text ? value->text : ""; }',
  "static double vela_json_number(VelaJson *value) { return value && value->kind == VELA_JSON_NUMBER ? value->number : 0; }",
  "static bool vela_json_bool(VelaJson *value) { return value && value->kind == VELA_JSON_BOOL && value->boolean; }",
  "static VelaJson *vela_json_text(const char *text) {",
  "  VelaJson *node = vela_json_make(VELA_JSON_STRING);",
  "  size_t length = strlen(text);",
  "  node->text = malloc(length + 1);",
  "  memcpy(node->text, text, length + 1);",
  "  return node;",
  "}",
  "static VelaJson *vela_json_number_value(double number) { VelaJson *node = vela_json_make(VELA_JSON_NUMBER); node->number = number; return node; }",
  "static VelaJson *vela_json_bool_value(bool boolean) { VelaJson *node = vela_json_make(VELA_JSON_BOOL); node->boolean = boolean; return node; }",
  "static VelaJson *vela_json_null_value(void) { return vela_json_make(VELA_JSON_NULL); }",
  "static VelaJson *vela_json_array_value(void) { return vela_json_make(VELA_JSON_ARRAY); }",
  "static VelaJson *vela_json_object_value(void) { return vela_json_make(VELA_JSON_OBJECT); }",
  "static void vela_json_append(VelaJson *array, VelaJson *value) { if (array) vela_json_push(array, value); }",
  "static void vela_json_insert(VelaJson *object, const char *key, VelaJson *value) {",
  "  if (!object) return;",
  "  size_t length = strlen(key);",
  "  char *copy = malloc(length + 1);",
  "  memcpy(copy, key, length + 1);",
  "  vela_json_put(object, copy, value);",
  "}",
  "static const char *vela_json_stringify(VelaJson *value) {",
  '  if (!value) return "null";',
  '  if (value->kind == VELA_JSON_NULL) return "null";',
  '  if (value->kind == VELA_JSON_BOOL) return value->boolean ? "true" : "false";',
  "  if (value->kind == VELA_JSON_NUMBER) {",
  "    char buffer[64];",
  '    snprintf(buffer, sizeof buffer, "%g", value->number);',
  "    char *out = malloc(strlen(buffer) + 1);",
  "    strcpy(out, buffer);",
  "    return out;",
  "  }",
  "  if (value->kind == VELA_JSON_STRING) {",
  '    const char *text = value->text ? value->text : "";',
  "    size_t length = strlen(text);",
  "    char *out = malloc(length * 2 + 3);",
  "    size_t write = 0;",
  "    out[write++] = '\"';",
  "    for (size_t i = 0; i < length; i++) {",
  "      char ch = text[i];",
  "      if (ch == '\"' || ch == '\\\\') { out[write++] = '\\\\'; out[write++] = ch; }",
  "      else if (ch == '\\n') { out[write++] = '\\\\'; out[write++] = 'n'; }",
  "      else out[write++] = ch;",
  "    }",
  "    out[write++] = '\"';",
  "    out[write] = 0;",
  "    return out;",
  "  }",
  "  if (value->kind == VELA_JSON_ARRAY) {",
  '    const char *out = "[";',
  "    for (long i = 0; i < value->length; i++) {",
  '      if (i > 0) out = vela_concat(out, ",");',
  "      out = vela_concat(out, vela_json_stringify(value->items[i]));",
  "    }",
  '    return vela_concat(out, "]");',
  "  }",
  "  if (value->kind == VELA_JSON_OBJECT) {",
  '    const char *out = "{";',
  "    for (long i = 0; i < value->length; i++) {",
  '      if (i > 0) out = vela_concat(out, ",");',
  '      out = vela_concat(out, "\\"");',
  "      out = vela_concat(out, value->keys[i]);",
  '      out = vela_concat(out, "\\":");',
  "      out = vela_concat(out, vela_json_stringify(value->items[i]));",
  "    }",
  '    return vela_concat(out, "}");',
  "  }",
  '  return "null";',
  "}",
];

/** SDL2 window/render/text shim, emitted only for programs that use `ui`. */
const UI_PRELUDE: string[] = [
  "#include <SDL2/SDL.h>",
  "#include <SDL2/SDL_ttf.h>",
  "#include <SDL2/SDL_image.h>",
  "",
  "typedef struct VelaWindow { SDL_Window *window; SDL_Renderer *renderer; TTF_Font *font; int width; int height; int last_key; char text[64]; } VelaWindow;",
  "static VelaWindow *vela_ui_window(double width, double height, const char *title) {",
  "  static bool initialized = false;",
  "  if (!initialized) { SDL_Init(SDL_INIT_VIDEO); TTF_Init(); initialized = true; }",
  "  VelaWindow *w = malloc(sizeof *w);",
  "  w->width = (int)width;",
  "  w->height = (int)height;",
  "  w->window = SDL_CreateWindow(title, SDL_WINDOWPOS_UNDEFINED, SDL_WINDOWPOS_UNDEFINED, w->width, w->height, SDL_WINDOW_SHOWN | SDL_WINDOW_RESIZABLE);",
  "  if (!w->window) return NULL;",
  "  w->renderer = SDL_CreateRenderer(w->window, -1, SDL_RENDERER_SOFTWARE);",
  "  if (!w->renderer) w->renderer = SDL_CreateSoftwareRenderer(SDL_GetWindowSurface(w->window));",
  '  static const char *fonts[] = { "/usr/share/fonts/ttf-dejavu/DejaVuSans.ttf", "/usr/share/fonts/TTF/DejaVuSans.ttf", "/usr/share/fonts/dejavu/DejaVuSans.ttf", "/usr/share/fonts/noto/NotoSans-Regular.ttf", "/System/Library/Fonts/Helvetica.ttc", NULL };',
  "  w->font = NULL;",
  "  for (int i = 0; fonts[i] && !w->font; i++) w->font = TTF_OpenFont(fonts[i], 16);",
  "  w->last_key = 0;",
  "  w->text[0] = 0;",
  "  SDL_StartTextInput();",
  "  return w;",
  "}",
  "static void vela_ui_color(SDL_Renderer *renderer, double color) {",
  "  int c = (int)color;",
  "  SDL_SetRenderDrawColor(renderer, (c >> 16) & 0xFF, (c >> 8) & 0xFF, c & 0xFF, 255);",
  "}",
  "static void vela_ui_frame(VelaWindow *w, double color) {",
  "  if (!w || !w->renderer) return;",
  "  vela_ui_color(w->renderer, color);",
  "  SDL_RenderClear(w->renderer);",
  "}",
  "static void vela_ui_rect(VelaWindow *w, double x, double y, double width, double height, double color) {",
  "  if (!w || !w->renderer) return;",
  "  vela_ui_color(w->renderer, color);",
  "  SDL_Rect rect = { (int)x, (int)y, (int)width, (int)height };",
  "  SDL_RenderFillRect(w->renderer, &rect);",
  "}",
  "static void vela_ui_rect_alpha(VelaWindow *w, double x, double y, double width, double height, double color, double alpha) {",
  "  if (!w || !w->renderer) return;",
  "  int c = (int)color;",
  "  SDL_SetRenderDrawBlendMode(w->renderer, SDL_BLENDMODE_BLEND);",
  "  SDL_SetRenderDrawColor(w->renderer, (c >> 16) & 0xFF, (c >> 8) & 0xFF, c & 0xFF, (Uint8)(int)alpha);",
  "  SDL_Rect rect = { (int)x, (int)y, (int)width, (int)height };",
  "  SDL_RenderFillRect(w->renderer, &rect);",
  "  SDL_SetRenderDrawBlendMode(w->renderer, SDL_BLENDMODE_NONE);",
  "}",
  "static void vela_ui_circle(VelaWindow *w, double cx, double cy, double radius, double color) {",
  "  if (!w || !w->renderer) return;",
  "  vela_ui_color(w->renderer, color);",
  "  int r = (int)radius;",
  "  for (int dy = -r; dy <= r; dy++) {",
  "    int dx = (int)(sqrt((double)(r * r - dy * dy)) + 0.5);",
  "    SDL_Rect span = { (int)cx - dx, (int)cy + dy, dx * 2 + 1, 1 };",
  "    SDL_RenderFillRect(w->renderer, &span);",
  "  }",
  "}",
  "static void vela_ui_round_rect(VelaWindow *w, double x, double y, double width, double height, double radius, double color) {",
  "  if (!w || !w->renderer) return;",
  "  vela_ui_color(w->renderer, color);",
  "  int left = (int)x, top = (int)y, wd = (int)width, ht = (int)height, r = (int)radius;",
  "  if (r > wd / 2) r = wd / 2;",
  "  if (r > ht / 2) r = ht / 2;",
  "  SDL_Rect middle = { left, top + r, wd, ht - 2 * r };",
  "  SDL_RenderFillRect(w->renderer, &middle);",
  "  for (int dy = 0; dy < r; dy++) {",
  "    int dx = (int)(sqrt((double)(r * r - (r - dy) * (r - dy))) + 0.5);",
  "    SDL_Rect topSpan = { left + r - dx, top + dy, wd - 2 * (r - dx), 1 };",
  "    SDL_RenderFillRect(w->renderer, &topSpan);",
  "    SDL_Rect bottomSpan = { left + r - dx, top + ht - 1 - dy, wd - 2 * (r - dx), 1 };",
  "    SDL_RenderFillRect(w->renderer, &bottomSpan);",
  "  }",
  "}",
  "static void vela_ui_text(VelaWindow *w, double x, double y, const char *text, double color) {",
  "  if (!w || !w->renderer || !w->font) return;",
  "  int c = (int)color;",
  "  SDL_Color sdl = { (Uint8)((c >> 16) & 0xFF), (Uint8)((c >> 8) & 0xFF), (Uint8)(c & 0xFF), 255 };",
  "  SDL_Surface *surface = TTF_RenderUTF8_Blended(w->font, text, sdl);",
  "  if (!surface) return;",
  "  SDL_Texture *texture = SDL_CreateTextureFromSurface(w->renderer, surface);",
  "  if (texture) {",
  "    SDL_Rect dst = { (int)x, (int)y, surface->w, surface->h };",
  "    SDL_RenderCopy(w->renderer, texture, NULL, &dst);",
  "    SDL_DestroyTexture(texture);",
  "  }",
  "  SDL_FreeSurface(surface);",
  "}",
  "static void vela_ui_present(VelaWindow *w) { if (w && w->renderer) SDL_RenderPresent(w->renderer); }",
  "static double vela_ui_poll(VelaWindow *w) {",
  "  SDL_Event event;",
  "  while (SDL_PollEvent(&event)) {",
  "    if (event.type == SDL_QUIT) return 1;",
  "    if (event.type == SDL_TEXTINPUT) { if (w) { strncpy(w->text, event.text.text, sizeof w->text - 1); w->text[sizeof w->text - 1] = 0; } return 7; }",
  "    if (event.type == SDL_KEYDOWN) { if (w) w->last_key = event.key.keysym.sym; return 2; }",
  "    if (event.type == SDL_MOUSEBUTTONDOWN && event.button.button == SDL_BUTTON_RIGHT) return 6;",
  "    if (event.type == SDL_MOUSEBUTTONDOWN) return 3;",
  "    if (event.type == SDL_MOUSEBUTTONUP) return 4;",
  "    if (event.type == SDL_MOUSEMOTION) return 5;",
  "  }",
  "  return 0;",
  "}",
  "static double vela_ui_mouse_x(void) { int x = 0, y = 0; SDL_GetMouseState(&x, &y); return x; }",
  "static double vela_ui_mouse_y(void) { int x = 0, y = 0; SDL_GetMouseState(&x, &y); return y; }",
  "static double vela_ui_mouse_down(void) { int x = 0, y = 0; return SDL_GetMouseState(&x, &y) != 0; }",
  "static double vela_ui_key(VelaWindow *w) { return w ? w->last_key : 0; }",
  "static const char *vela_ui_text_input(VelaWindow *w) { return w ? w->text : \"\"; }",
  "static double vela_ui_width(VelaWindow *w) { int width = 0, height = 0; if (w && w->window) SDL_GetWindowSize(w->window, &width, &height); return width; }",
  "static double vela_ui_height(VelaWindow *w) { int width = 0, height = 0; if (w && w->window) SDL_GetWindowSize(w->window, &width, &height); return height; }",
  "static double vela_ui_pixel(VelaWindow *w, double x, double y) {",
  "  if (!w || !w->renderer) return -1;",
  "  SDL_Rect rect = { (int)x, (int)y, 1, 1 };",
  "  Uint32 pixel = 0;",
  "  if (SDL_RenderReadPixels(w->renderer, &rect, SDL_PIXELFORMAT_RGBA8888, &pixel, 4) != 0) return -1;",
  "  static SDL_PixelFormat *format = NULL;",
  "  if (!format) format = SDL_AllocFormat(SDL_PIXELFORMAT_RGBA8888);",
  "  Uint8 r, g, b, a;",
  "  SDL_GetRGBA(pixel, format, &r, &g, &b, &a);",
  "  return (r << 16) | (g << 8) | b;",
  "}",
  "static bool vela_ui_save(VelaWindow *w, const char *path) {",
  "  if (!w || !w->renderer) return false;",
  "  int width = 0, height = 0;",
  "  SDL_GetRendererOutputSize(w->renderer, &width, &height);",
  "  SDL_Surface *surface = SDL_CreateRGBSurfaceWithFormat(0, width, height, 32, SDL_PIXELFORMAT_RGBA8888);",
  "  if (!surface) return false;",
  "  if (SDL_RenderReadPixels(w->renderer, NULL, SDL_PIXELFORMAT_RGBA8888, surface->pixels, surface->pitch) != 0) { SDL_FreeSurface(surface); return false; }",
  "  bool ok = IMG_SavePNG(surface, path) == 0;",
  "  SDL_FreeSurface(surface);",
  "  return ok;",
  "}",
];

/** Pseudo-terminal shim, emitted only for programs that use pty builtins. */
const PTY_PRELUDE: string[] = [
  "#include <fcntl.h>",
  "#include <poll.h>",
  "#include <termios.h>",
  "#include <sys/ioctl.h>",
  "",
  "typedef struct VelaPty { int master; char name[128]; } VelaPty;",
  "static VelaPty *vela_pty_open(void) {",
  "  VelaPty *pty = malloc(sizeof *pty);",
  "  pty->master = posix_openpt(O_RDWR | O_NOCTTY);",
  "  if (pty->master < 0) { free(pty); return NULL; }",
  "  grantpt(pty->master);",
  "  unlockpt(pty->master);",
  "  const char *name = ptsname(pty->master);",
  "  if (!name) { close(pty->master); free(pty); return NULL; }",
  "  strncpy(pty->name, name, sizeof pty->name - 1);",
  "  pty->name[sizeof pty->name - 1] = 0;",
  "  return pty;",
  "}",
  "static int vela_pty_spawn(VelaPty *pty, const char *command) {",
  "  if (!pty) return -1;",
  "  pid_t pid = fork();",
  "  if (pid == 0) {",
  "    setsid();",
  "    int slave = open(pty->name, O_RDWR);",
  "    if (slave < 0) _exit(127);",
  "    ioctl(slave, TIOCSCTTY, 0);",
  "    dup2(slave, 0); dup2(slave, 1); dup2(slave, 2);",
  "    if (slave > 2) close(slave);",
  "    close(pty->master);",
  '    execl("/bin/sh", "sh", "-c", command, (char *)NULL);',
  "    _exit(127);",
  "  }",
  "  return (int)pid;",
  "}",
  "static bool vela_pty_write(VelaPty *pty, const char *text) {",
  "  if (!pty) return false;",
  "  return write(pty->master, text, strlen(text)) >= 0;",
  "}",
  "static const char *vela_pty_read(VelaPty *pty) {",
  "  static char buffer[4096];",
  '  if (!pty) return "";',
  "  struct pollfd fds = { pty->master, POLLIN, 0 };",
  "  if (poll(&fds, 1, 2000) <= 0) return \"\";",
  "  ssize_t n = read(pty->master, buffer, sizeof buffer - 1);",
  '  if (n <= 0) return "";',
  "  buffer[n] = 0;",
  "  return buffer;",
  "}",
  "static void vela_pty_close(VelaPty *pty) {",
  "  if (!pty) return;",
  "  close(pty->master);",
  "  free(pty);",
  "}",
];

/** Renders a Vela string as a C string literal. */
function cStringLiteral(value: string): string {
  let out = '"';
  for (const ch of value) {
    switch (ch) {
      case '"':
        out += '\\"';
        break;
      case "\\":
        out += "\\\\";
        break;
      case "\n":
        out += "\\n";
        break;
      case "\t":
        out += "\\t";
        break;
      case "\r":
        out += "\\r";
        break;
      case "\0":
        out += "\\0";
        break;
      default:
        out += ch;
    }
  }
  return `${out}"`;
}

/** Stable C-safe encoding of a type, used to mangle instantiation names. */
function mangleType(type: Type): string {
  return typeToString(type).replace(/[^A-Za-z0-9]/g, "_");
}

function structName(type: InterfaceType | EnumType): string {
  return `S_${mangleType(type)}`;
}

/** Maps a Vela type to its C representation. */
export function cTypeOf(type: Type | undefined): string {
  if (!type) return "double";
  switch (type.kind) {
    case "number":
      return "double";
    case "bool":
      return "bool";
    case "string":
      return "const char *";
    case "void":
      return "void";
    case "interface":
      return structName(type);
    case "enum":
      return structName(type);
    case "reference":
      return `${cTypeOf(type.to)} *`;
    case "function":
      return `Fn_${mangleType(type)}`;
    case "typeParam":
      return "double";
    case "union": {
      // The first member decides the representation; use same-shaped members.
      const first = type.types[0];
      return first ? cTypeOf(first) : "double";
    }
    case "literal":
      if (type.literalKind === "string") return "const char *";
      if (type.literalKind === "bool") return "bool";
      return "double";
    case "thread":
      return "pthread_t";
    case "mutex":
      return "pthread_mutex_t";
    case "socket":
      return "int";
    case "process":
      return "int";
    case "window":
      return "VelaWindow *";
    case "pty":
      return "VelaPty *";
    case "json":
      return "VelaJson *";
    case "fileStat":
      return "VelaStat *";
    case "regex":
      return "VelaRegex *";
    case "arc":
      return `A_${mangleType(type)}`;
    case "channel":
      return `C_${mangleType(type)}`;
    case "vec":
      return `V_${mangleType(type)}`;
    case "map":
      return `M_${mangleType(type)}`;
    case "set":
      return `Se_${mangleType(type)}`;
    case "error":
      return "double";
  }
}

interface InterfaceInstance {
  key: string;
  declaration: InterfaceDeclaration;
  type: InterfaceType;
  mapping: Map<string, Type>;
}

interface EnumInstance {
  key: string;
  declaration: EnumDeclaration;
  type: EnumType;
  mapping: Map<string, Type>;
}

interface VariantInfo {
  name: string;
  enumName: string;
  index: number;
  hasPayload: boolean;
}

interface StructField {
  name: string;
  type: Type;
}

interface ClosureCapture {
  name: string;
  type: Type;
}

interface ClosureInfo {
  id: number;
  arrow: ArrowFunction;
  captures: ClosureCapture[];
}

interface StructDef {
  key: string;
  kind: "interface" | "enum";
  fields: StructField[];
  span: { line: number; column: number };
}

interface FunctionInstance {
  key: string;
  declaration: FunctionDeclaration;
  mapping: Map<string, Type>;
}

/** Lowers a type-checked Vela program to C, monomorphizing generics. */
export function generateC(
  program: Program,
  types: ReadonlyMap<object, Type>,
  file = "<source>",
): CodegenResult {
  return new CodeGenerator(types, file).generate(program);
}

export class CodeGenerator {
  private readonly types: ReadonlyMap<object, Type>;
  /** Source name used in diagnostics such as panic locations. */
  private readonly file: string;
  private readonly diagnostics: Diagnostic[] = [];
  private readonly interfaceDecls = new Map<string, InterfaceDeclaration>();
  private readonly enumDecls = new Map<string, EnumDeclaration>();
  private readonly functionDecls = new Map<string, FunctionDeclaration>();
  private readonly interfaceInstances = new Map<string, InterfaceInstance>();
  private readonly enumInstances = new Map<string, EnumInstance>();
  private readonly variantInfo = new Map<string, VariantInfo>();
  /** Functions started through `thread.spawn`, which need C entry wrappers. */
  private readonly spawnTargets = new Set<string>();
  private readonly functionInstances = new Map<string, FunctionInstance>();
  /** Monomorphized Arc<T> instantiations. */
  private readonly arcInstances = new Map<string, Type>();
  /** Monomorphized Channel<T> instantiations. */
  private readonly channelInstances = new Map<string, Type>();
  /** Monomorphized Vec<T> instantiations. */
  private readonly vecInstances = new Map<string, Type>();
  /** Monomorphized Map<K, V> instantiations. */
  private readonly mapInstances = new Map<string, Type>();
  /** Monomorphized Set<T> instantiations. */
  private readonly setInstances = new Map<string, Type>();
  /** Function types used as values (closures). */
  private readonly functionTypeInstances = new Map<string, FunctionType>();
  /** Lifted closure functions. */
  private readonly closures: ClosureInfo[] = [];
  private readonly closureIds = new Map<ArrowFunction, number>();
  /** Captured names of the closure currently being emitted. */
  private captureEnv: Map<string, string> | null = null;
  /** Type parameter mapping of the instantiation currently being emitted. */
  private mapping = new Map<string, Type>();
  /** Counter for unique C temporaries. */
  private temporaries = 0;
  /** True when the program uses the `ui` SDL shim. */
  private usesUI = false;
  /** True when the program uses the PTY shim. */
  private usesPty = false;
  /** True when the program uses the JSON shim. */
  private usesJson = false;
  /** Return type of the function being emitted, for `?`. */
  private currentReturn: Type | undefined;

  constructor(types: ReadonlyMap<object, Type>, file = "<source>") {
    this.types = types;
    this.file = file;
  }

  generate(program: Program): CodegenResult {
    for (const statement of program.statements) {
      if (statement.kind === "interface") {
        this.interfaceDecls.set(statement.name, statement);
      } else if (statement.kind === "fn") {
        this.functionDecls.set(statement.name, statement);
      } else if (statement.kind === "enum") {
        this.enumDecls.set(statement.name, statement);
        statement.variants.forEach((variant, index) => {
          if (!this.variantInfo.has(variant.name)) {
            this.variantInfo.set(variant.name, {
              name: variant.name,
              enumName: statement.name,
              index,
              hasPayload: variant.payload !== undefined,
            });
          }
        });
      }
    }

    // Discover every reachable instantiation starting from top-level code.
    for (const statement of program.statements) {
      if (statement.kind === "fn" || statement.kind === "interface") continue;
      this.collectStatement(statement, new Map());
    }

    const writer = new Writer();
    for (const line of PRELUDE) writer.line(line);
    if (this.usesUI) {
      for (const line of UI_PRELUDE) writer.line(line);
    }
    if (this.usesPty) {
      for (const line of PTY_PRELUDE) writer.line(line);
    }
    if (this.usesJson) {
      for (const line of JSON_PRELUDE) writer.line(line);
    }
    this.emitHandleTypedefs(writer);
    this.emitTypes(writer);
    this.emitHandleImpls(writer);
    this.emitClosures(writer);
    this.emitPrototypes(writer);
    this.emitThreadWrappers(writer);
    this.emitGlobals(program, writer);
    this.emitFunctions(writer);
    this.emitMain(program, writer);
    return { code: writer.toString(), diagnostics: this.diagnostics };
  }

  // --------------------------------------------------------------- helpers

  private error(message: string, span: { line: number; column: number }): void {
    this.diagnostics.push(diagnostic("error", message, span));
  }

  /** Emits the monomorphized Arc<T> control blocks and their atomic helpers. */
  private emitHandleTypedefs(writer: Writer): void {
    if (
      this.arcInstances.size === 0 &&
      this.channelInstances.size === 0 &&
      this.vecInstances.size === 0 &&
      this.mapInstances.size === 0 &&
      this.setInstances.size === 0
    ) {
      return;
    }
    writer.line("");
    for (const type of this.arcInstances.values()) {
      const name = `A_${mangleType(type)}`;
      writer.line(`typedef struct ${name} *${name};`);
    }
    for (const type of this.channelInstances.values()) {
      const name = `C_${mangleType(type)}`;
      writer.line(`typedef struct ${name} *${name};`);
    }
    for (const type of this.vecInstances.values()) {
      const name = `V_${mangleType(type)}`;
      writer.line(`typedef struct ${name} *${name};`);
    }
    for (const type of this.mapInstances.values()) {
      const name = `M_${mangleType(type)}`;
      writer.line(`typedef struct ${name} *${name};`);
    }
    for (const type of this.setInstances.values()) {
      const name = `Se_${mangleType(type)}`;
      writer.line(`typedef struct ${name} *${name};`);
    }
  }

  /** C comparison for a collection key. */
  private keyEquals(type: Type, left: string, right: string): string {
    if (type.kind === "string") return `strcmp(${left}, ${right}) == 0`;
    return `${left} == ${right}`;
  }

  /** Definitions of the heap handles, after the structs they may contain. */
  private emitHandleImpls(writer: Writer): void {
    if (this.functionTypeInstances.size > 0) {
      writer.line("");
      for (const [key, type] of this.functionTypeInstances) {
        const name = `Fn_${key}`;
        const params = type.params.map((param, i) => `${cTypeOf(param)} p${i}`).join(", ");
        writer.line(`typedef struct ${name} ${name};`);
        writer.line(
          `struct ${name} { ${cTypeOf(type.returnType)} (*fn)(void *${params ? ", " + params : ""}); void *env; };`,
        );
      }
    }
    if (this.arcInstances.size > 0) {
      writer.line("");
      for (const type of this.arcInstances.values()) {
        if (type.kind !== "arc") continue;
        const suffix = mangleType(type);
        const name = `A_${suffix}`;
        const value = cTypeOf(type.inner);
        writer.line(`struct ${name} { _Atomic long refs; ${value} value; };`);
        writer.line(
          `static ${name} v_arc_new_${suffix}(${value} value) { ${name} a = malloc(sizeof *a); atomic_init(&a->refs, 1); a->value = value; return a; }`,
        );
        writer.line(
          `static ${name} v_arc_clone_${suffix}(${name} a) { atomic_fetch_add(&a->refs, 1); return a; }`,
        );
        writer.line(`static ${value} v_arc_get_${suffix}(${name} a) { return a->value; }`);
        writer.line(
          `static void v_arc_drop_${suffix}(${name} a) { if (atomic_fetch_sub(&a->refs, 1) == 1) { free(a); } }`,
        );
      }
    }
    if (this.channelInstances.size > 0) {
      writer.line("");
      for (const type of this.channelInstances.values()) {
        if (type.kind !== "channel") continue;
        const suffix = mangleType(type);
        const name = `C_${suffix}`;
        const value = cTypeOf(type.inner);
        writer.line(
          `struct ${name} { pthread_mutex_t mutex; pthread_cond_t full; pthread_cond_t empty; bool has_value; ${value} value; };`,
        );
        writer.line(
          `static ${name} v_channel_new_${suffix}(void) { ${name} ch = malloc(sizeof *ch); pthread_mutex_init(&ch->mutex, NULL); pthread_cond_init(&ch->full, NULL); pthread_cond_init(&ch->empty, NULL); ch->has_value = false; return ch; }`,
        );
        writer.line(
          `static void v_channel_send_${suffix}(${name} ch, ${value} value) { pthread_mutex_lock(&ch->mutex); while (ch->has_value) { pthread_cond_wait(&ch->empty, &ch->mutex); } ch->value = value; ch->has_value = true; pthread_cond_signal(&ch->full); pthread_mutex_unlock(&ch->mutex); }`,
        );
        writer.line(
          `static ${value} v_channel_receive_${suffix}(${name} ch) { pthread_mutex_lock(&ch->mutex); while (!ch->has_value) { pthread_cond_wait(&ch->full, &ch->mutex); } ${value} value = ch->value; ch->has_value = false; pthread_cond_signal(&ch->empty); pthread_mutex_unlock(&ch->mutex); return value; }`,
        );
      }
    }
    if (this.vecInstances.size > 0) {
      writer.line("");
      for (const type of this.vecInstances.values()) {
        if (type.kind !== "vec") continue;
        const suffix = mangleType(type);
        const name = `V_${suffix}`;
        const value = cTypeOf(type.inner);
        writer.line(`struct ${name} { ${value} *items; long length; long capacity; };`);
        writer.line(
          `static ${name} v_vec_new_${suffix}(void) { ${name} v = malloc(sizeof *v); v->items = NULL; v->length = 0; v->capacity = 0; return v; }`,
        );
        writer.line(
          `static void v_vec_push_${suffix}(${name} v, ${value} item) { if (v->length == v->capacity) { v->capacity = v->capacity == 0 ? 4 : v->capacity * 2; v->items = realloc(v->items, sizeof(${value}) * (size_t)v->capacity); } v->items[v->length++] = item; }`,
        );
        writer.line(
          `static ${value} v_vec_get_${suffix}(${name} v, double index) { long i = (long)index; if (i < 0 || i >= v->length) { ${value} zero = { 0 }; return zero; } return v->items[i]; }`,
        );
        writer.line(
          `static void v_vec_set_${suffix}(${name} v, double index, ${value} item) { long i = (long)index; if (i < 0 || i >= v->length) return; v->items[i] = item; }`,
        );
        writer.line(`static double v_vec_length_${suffix}(${name} v) { return (double)v->length; }`);
        writer.line(
          `static void v_vec_remove_at_${suffix}(${name} v, double index) { long i = (long)index; if (i < 0 || i >= v->length) return; for (long j = i; j < v->length - 1; j++) v->items[j] = v->items[j + 1]; v->length--; }`,
        );
      }
    }
    if (this.mapInstances.size > 0) {
      writer.line("");
      for (const type of this.mapInstances.values()) {
        if (type.kind !== "map") continue;
        const suffix = mangleType(type);
        const name = `M_${suffix}`;
        const key = cTypeOf(type.key);
        const value = cTypeOf(type.value);
        const equals = this.keyEquals(type.key, "m->keys[i]", "key");
        writer.line(`struct ${name} { ${key} *keys; ${value} *values; long length; long capacity; };`);
        writer.line(
          `static ${name} v_map_new_${suffix}(void) { ${name} m = malloc(sizeof *m); m->keys = NULL; m->values = NULL; m->length = 0; m->capacity = 0; return m; }`,
        );
        writer.line(
          `static long v_map_find_${suffix}(${name} m, ${key} key) { for (long i = 0; i < m->length; i++) { if (${equals}) return i; } return -1; }`,
        );
        writer.line(
          `static void v_map_insert_${suffix}(${name} m, ${key} key, ${value} value) { long index = v_map_find_${suffix}(m, key); if (index >= 0) { m->values[index] = value; return; } if (m->length == m->capacity) { m->capacity = m->capacity == 0 ? 4 : m->capacity * 2; m->keys = realloc(m->keys, sizeof(${key}) * (size_t)m->capacity); m->values = realloc(m->values, sizeof(${value}) * (size_t)m->capacity); } m->keys[m->length] = key; m->values[m->length] = value; m->length++; }`,
        );
        writer.line(
          `static ${value} v_map_get_${suffix}(${name} m, ${key} key) { long index = v_map_find_${suffix}(m, key); if (index < 0) { ${value} zero = { 0 }; return zero; } return m->values[index]; }`,
        );
        writer.line(
          `static bool v_map_contains_${suffix}(${name} m, ${key} key) { return v_map_find_${suffix}(m, key) >= 0; }`,
        );
        writer.line(
          `static void v_map_remove_${suffix}(${name} m, ${key} key) { long index = v_map_find_${suffix}(m, key); if (index < 0) return; for (long i = index; i < m->length - 1; i++) { m->keys[i] = m->keys[i + 1]; m->values[i] = m->values[i + 1]; } m->length--; }`,
        );
        writer.line(`static double v_map_length_${suffix}(${name} m) { return (double)m->length; }`);
      }
    }
    if (this.setInstances.size > 0) {
      writer.line("");
      for (const type of this.setInstances.values()) {
        if (type.kind !== "set") continue;
        const suffix = mangleType(type);
        const name = `Se_${suffix}`;
        const inner = cTypeOf(type.inner);
        const equals = this.keyEquals(type.inner, "s->items[i]", "item");
        writer.line(`struct ${name} { ${inner} *items; long length; long capacity; };`);
        writer.line(
          `static ${name} v_set_new_${suffix}(void) { ${name} s = malloc(sizeof *s); s->items = NULL; s->length = 0; s->capacity = 0; return s; }`,
        );
        writer.line(
          `static long v_set_find_${suffix}(${name} s, ${inner} item) { for (long i = 0; i < s->length; i++) { if (${equals}) return i; } return -1; }`,
        );
        writer.line(
          `static void v_set_insert_${suffix}(${name} s, ${inner} item) { if (v_set_find_${suffix}(s, item) >= 0) return; if (s->length == s->capacity) { s->capacity = s->capacity == 0 ? 4 : s->capacity * 2; s->items = realloc(s->items, sizeof(${inner}) * (size_t)s->capacity); } s->items[s->length++] = item; }`,
        );
        writer.line(
          `static bool v_set_contains_${suffix}(${name} s, ${inner} item) { return v_set_find_${suffix}(s, item) >= 0; }`,
        );
        writer.line(
          `static void v_set_remove_${suffix}(${name} s, ${inner} item) { long index = v_set_find_${suffix}(s, item); if (index < 0) return; for (long i = index; i < s->length - 1; i++) { s->items[i] = s->items[i + 1]; } s->length--; }`,
        );
        writer.line(`static double v_set_length_${suffix}(${name} s) { return (double)s->length; }`);
      }
    }
  }

  private cType(type: Type | undefined): string {
    return cTypeOf(substitute(type ?? ERROR_TYPE, this.mapping));
  }

  private typeOf(expression: Expression, mapping: ReadonlyMap<string, Type>): Type {
    return substitute(this.types.get(expression) ?? ERROR_TYPE, mapping);
  }

  // ------------------------------------------------------------ collection

  private recordType(type: Type | undefined, mapping: ReadonlyMap<string, Type>): void {
    if (!type) return;
    this.recordConcreteType(substitute(type, mapping));
  }

  private recordConcreteType(type: Type): void {
    switch (type.kind) {
      case "interface": {
        const key = structName(type);
        if (this.interfaceInstances.has(key)) return;
        const declaration = this.interfaceDecls.get(type.name);
        if (!declaration) return;
        const mapping = new Map<string, Type>();
        (declaration.typeParams ?? []).forEach((param, i) => {
          mapping.set(param.name, type.args[i] ?? ERROR_TYPE);
        });
        this.interfaceInstances.set(key, { key, declaration, type, mapping });
        for (const field of declaration.fields) {
          this.recordConcreteType(substitute(this.types.get(field) ?? ERROR_TYPE, mapping));
        }
        return;
      }
      case "enum": {
        const key = structName(type);
        if (this.enumInstances.has(key)) return;
        const declaration = this.enumDecls.get(type.name);
        if (!declaration) return;
        const mapping = new Map<string, Type>();
        (declaration.typeParams ?? []).forEach((param, i) => {
          mapping.set(param.name, type.args[i] ?? ERROR_TYPE);
        });
        this.enumInstances.set(key, { key, declaration, type, mapping });
        for (const variant of declaration.variants) {
          if (!variant.payload) continue;
          this.recordConcreteType(substitute(this.types.get(variant) ?? ERROR_TYPE, mapping));
        }
        return;
      }
      case "reference":
        this.recordConcreteType(type.to);
        return;
      case "arc":
        if (!this.arcInstances.has(mangleType(type))) {
          this.arcInstances.set(mangleType(type), type);
          this.recordConcreteType(type.inner);
        }
        return;
      case "channel":
        if (!this.channelInstances.has(mangleType(type))) {
          this.channelInstances.set(mangleType(type), type);
          this.recordConcreteType(type.inner);
        }
        return;
      case "vec":
        if (!this.vecInstances.has(mangleType(type))) {
          this.vecInstances.set(mangleType(type), type);
          this.recordConcreteType(type.inner);
        }
        return;
      case "map":
        if (!this.mapInstances.has(mangleType(type))) {
          this.mapInstances.set(mangleType(type), type);
          this.recordConcreteType(type.key);
          this.recordConcreteType(type.value);
        }
        return;
      case "set":
        if (!this.setInstances.has(mangleType(type))) {
          this.setInstances.set(mangleType(type), type);
          this.recordConcreteType(type.inner);
        }
        return;
      case "function":
        for (const param of type.params) this.recordConcreteType(param);
        this.recordConcreteType(type.returnType);
        if (!this.functionTypeInstances.has(mangleType(type))) {
          this.functionTypeInstances.set(mangleType(type), type);
        }
        return;
      default:
        return;
    }
  }

  private collectStatement(statement: Statement, mapping: ReadonlyMap<string, Type>): void {
    switch (statement.kind) {
      case "let":
        this.recordType(this.types.get(statement), mapping);
        if (statement.value) this.collectExpression(statement.value, mapping);
        return;
      case "fn":
      case "interface":
        return;
      case "return":
        if (statement.value) this.collectExpression(statement.value, mapping);
        return;
      case "if":
        this.collectExpression(statement.condition, mapping);
        this.collectBlock(statement.thenBranch, mapping);
        if (statement.elseBranch) {
          if (statement.elseBranch.kind === "block") {
            this.collectBlock(statement.elseBranch, mapping);
          } else {
            this.collectStatement(statement.elseBranch, mapping);
          }
        }
        return;
      case "while":
        this.collectExpression(statement.condition, mapping);
        this.collectBlock(statement.body, mapping);
        return;
      case "block":
        this.collectBlock(statement, mapping);
        return;
      case "expression":
        this.collectExpression(statement.expression, mapping);
        return;
    }
  }

  private collectBlock(block: BlockStatement, mapping: ReadonlyMap<string, Type>): void {
    for (const statement of block.statements) this.collectStatement(statement, mapping);
  }

  private collectExpression(expression: Expression, mapping: ReadonlyMap<string, Type>): void {
    this.recordType(this.types.get(expression), mapping);
    switch (expression.kind) {
      case "binary":
        this.collectExpression(expression.left, mapping);
        this.collectExpression(expression.right, mapping);
        return;
      case "unary":
        this.collectExpression(expression.operand, mapping);
        return;
      case "call": {
        if (
          expression.callee.kind === "member" &&
          expression.callee.object.kind === "identifier" &&
          expression.callee.object.name === "ui"
        ) {
          this.usesUI = true;
        }
        if (expression.callee.kind === "identifier" && PTY_BUILTINS.has(expression.callee.name)) {
          this.usesPty = true;
        }
        if (expression.callee.kind === "identifier" && JSON_BUILTINS.has(expression.callee.name)) {
          this.usesJson = true;
        }
        this.collectExpression(expression.callee, mapping);
        for (const arg of expression.args) this.collectExpression(arg, mapping);
        if (
          expression.callee.kind === "member" &&
          expression.callee.object.kind === "identifier" &&
          expression.callee.object.name === "thread" &&
          expression.callee.property === "spawn"
        ) {
          const target = expression.args[0];
          if (target?.kind === "identifier") {
            this.spawnTargets.add(target.name);
            const declaration = this.functionDecls.get(target.name);
            if (declaration) this.recordFunction(declaration, new Map());
          }
          return;
        }
        if (expression.callee.kind !== "identifier") return;
        if (expression.callee.name === "print") return;
        const declaration = this.functionDecls.get(expression.callee.name);
        const fnType = declaration ? this.types.get(declaration) : undefined;
        if (!declaration || fnType?.kind !== "function") return;
        const callMapping = new Map<string, Type>();
        fnType.params.forEach((param, i) => {
          const arg = expression.args[i];
          if (arg) inferType(param, this.typeOf(arg, mapping), callMapping);
        });
        this.recordFunction(declaration, callMapping);
        return;
      }
      case "member":
        this.collectExpression(expression.object, mapping);
        return;
      case "object":
        for (const field of expression.fields) this.collectExpression(field.value, mapping);
        return;
      case "match":
        this.collectExpression(expression.value, mapping);
        for (const arm of expression.arms) {
          if (arm.body.kind === "block") this.collectBlock(arm.body, mapping);
          else this.collectExpression(arm.body, mapping);
        }
        return;
      case "try":
        this.collectExpression(expression.value, mapping);
        return;
      case "arrow":
        this.registerClosure(expression);
        if (expression.body.kind === "block") this.collectBlock(expression.body, mapping);
        else this.collectExpression(expression.body, mapping);
        return;
      default:
        return;
    }
  }

  private recordFunction(
    declaration: FunctionDeclaration,
    mapping: ReadonlyMap<string, Type>,
  ): void {
    const full = this.completeMapping(declaration, mapping);
    const key = this.functionName(declaration, full);
    if (this.functionInstances.has(key)) return;
    if (this.functionInstances.size > 1000) {
      this.error("instantiation limit exceeded", declaration.span);
      return;
    }
    this.functionInstances.set(key, { key, declaration, mapping: full });
    const fnType = this.types.get(declaration);
    if (fnType?.kind === "function") {
      for (const param of fnType.params) this.recordConcreteType(substitute(param, full));
      this.recordConcreteType(substitute(fnType.returnType, full));
    }
    for (const statement of declaration.body.statements) {
      this.collectStatement(statement, full);
    }
  }

  private completeMapping(
    declaration: FunctionDeclaration,
    mapping: ReadonlyMap<string, Type>,
  ): Map<string, Type> {
    const result = new Map<string, Type>();
    for (const param of declaration.typeParams ?? []) {
      result.set(param.name, mapping.get(param.name) ?? ERROR_TYPE);
    }
    return result;
  }

  private functionName(
    declaration: FunctionDeclaration,
    mapping: ReadonlyMap<string, Type>,
  ): string {
    const typeParams = declaration.typeParams ?? [];
    if (typeParams.length === 0) return `v_${declaration.name}`;
    const args = typeParams.map((param) => mangleType(mapping.get(param.name) ?? ERROR_TYPE));
    return `v_${declaration.name}_${args.join("_")}`;
  }

  // --------------------------------------------------------------- emission

  private emitTypes(writer: Writer): void {
    const defs = new Map<string, StructDef>();
    for (const instance of this.interfaceInstances.values()) {
      defs.set(instance.key, {
        key: instance.key,
        kind: "interface",
        fields: instance.declaration.fields.map((field) => ({
          name: `v_${field.name}`,
          type: substitute(this.types.get(field) ?? ERROR_TYPE, instance.mapping),
        })),
        span: instance.declaration.span,
      });
    }
    for (const instance of this.enumInstances.values()) {
      const fields: StructField[] = [];
      for (const variant of instance.declaration.variants) {
        if (!variant.payload) continue;
        fields.push({
          name: `v_${variant.name}`,
          type: substitute(this.types.get(variant) ?? ERROR_TYPE, instance.mapping),
        });
      }
      defs.set(instance.key, {
        key: instance.key,
        kind: "enum",
        fields,
        span: instance.declaration.span,
      });
    }
    if (defs.size === 0) return;

    writer.line("");
    for (const key of defs.keys()) writer.line(`typedef struct ${key} ${key};`);
    for (const def of this.orderDefs(defs)) {
      writer.line(`struct ${def.key} {`);
      if (def.kind === "enum") writer.line("int tag;", 1);
      if (def.kind === "interface") {
        for (const field of def.fields) writer.line(`${cTypeOf(field.type)} ${field.name};`, 1);
      } else if (def.fields.length > 0) {
        writer.line("union {", 1);
        for (const field of def.fields) writer.line(`${cTypeOf(field.type)} ${field.name};`, 2);
        writer.line("} data;", 1);
      }
      writer.line("};");
    }
  }

  /** Orders struct definitions so by-value field types are complete first. */
  private orderDefs(defs: ReadonlyMap<string, StructDef>): StructDef[] {
    const ordered: StructDef[] = [];
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const visit = (def: StructDef): void => {
      if (visited.has(def.key)) return;
      if (visiting.has(def.key)) {
        this.error(`recursive type '${def.key}' has infinite size`, def.span);
        return;
      }
      visiting.add(def.key);
      for (const field of def.fields) {
        for (const dependency of this.typeDependencies(field.type, defs)) visit(dependency);
      }
      visiting.delete(def.key);
      visited.add(def.key);
      ordered.push(def);
    };
    for (const def of defs.values()) visit(def);
    return ordered;
  }

  private typeDependencies(type: Type, defs: ReadonlyMap<string, StructDef>): StructDef[] {
    const dependencies: StructDef[] = [];
    const walk = (current: Type): void => {
      switch (current.kind) {
        case "interface":
        case "enum": {
          const dependency = defs.get(structName(current));
          if (dependency) dependencies.push(dependency);
          for (const arg of current.args) walk(arg);
          return;
        }
        case "reference":
          walk(current.to);
          return;
        case "function":
          for (const param of current.params) walk(param);
          walk(current.returnType);
          return;
        default:
          return;
      }
    };
    walk(type);
    return dependencies;
  }

  private signature(instance: FunctionInstance): string {
    const { declaration, mapping } = instance;
    const fnType = this.types.get(declaration);
    const returnType =
      fnType?.kind === "function"
        ? cTypeOf(substitute(fnType.returnType, mapping))
        : "void";
    const params = declaration.params.map((param, i) => {
      const type = fnType?.kind === "function" ? fnType.params[i] : undefined;
      return `${cTypeOf(type ? substitute(type, mapping) : undefined)} v_${param.name}`;
    });
    return `${returnType} ${instance.key}(${params.length > 0 ? params.join(", ") : "void"})`;
  }

  private emitPrototypes(writer: Writer): void {
    if (this.functionInstances.size === 0) return;
    writer.line("");
    for (const instance of this.functionInstances.values()) {
      writer.line(`${this.signature(instance)};`);
    }
  }

  /** pthread entry points for functions passed to `thread.spawn`. */
  private emitThreadWrappers(writer: Writer): void {
    if (this.spawnTargets.size === 0) return;
    writer.line("");
    for (const name of this.spawnTargets) {
      writer.line(
        `static void *v_thread_entry_${name}(void *arg) { (void)arg; v_${name}(); return NULL; }`,
      );
    }
  }

  private emitGlobals(program: Program, writer: Writer): void {
    const globals = program.statements.filter(
      (statement): statement is LetStatement => statement.kind === "let",
    );
    if (globals.length === 0) return;
    writer.line("");
    for (const global of globals) {
      writer.line(`${cTypeOf(this.types.get(global))} v_${global.name};`);
    }
  }

  private emitFunctions(writer: Writer): void {
    for (const instance of this.functionInstances.values()) {
      const saved = this.mapping;
      const savedReturn = this.currentReturn;
      this.mapping = instance.mapping;
      const fnType = this.types.get(instance.declaration);
      this.currentReturn =
        fnType?.kind === "function"
          ? substitute(fnType.returnType, instance.mapping)
          : undefined;
      writer.line("");
      writer.line(`${this.signature(instance)} {`);
      for (const statement of instance.declaration.body.statements) {
        this.statement(statement, 1, writer);
      }
      writer.line("}");
      this.mapping = saved;
      this.currentReturn = savedReturn;
    }
  }

  private emitMain(program: Program, writer: Writer): void {
    this.mapping = new Map();
    this.currentReturn = undefined;
    writer.line("");
    writer.line("int main(int argc, char **argv) {");
    writer.line("  vela_argc = argc;", 1);
    writer.line("  vela_argv = argv;", 1);
    for (const statement of program.statements) {
      if (statement.kind === "let") {
        if (statement.value) {
          if (this.isMutexInitializer(statement.value)) {
            writer.line(`pthread_mutex_init(&v_${statement.name}, NULL);`, 1);
          } else {
            writer.line(`v_${statement.name} = ${this.expression(statement.value)};`, 1);
          }
        }
      } else if (statement.kind !== "fn" && statement.kind !== "interface" && statement.kind !== "enum") {
        this.statement(statement, 1, writer);
      }
    }
    writer.line("  return 0;");
    writer.line("}");
  }

  // ------------------------------------------------------------ statements

  private statement(statement: Statement, depth: number, writer: Writer): void {
    switch (statement.kind) {
      case "let": {
        const type = substitute(this.types.get(statement) ?? ERROR_TYPE, this.mapping);
        if (type.kind === "void") {
          this.error(`cannot store a void value in '${statement.name}'`, statement.span);
        }
        if (type.kind === "mutex" && this.isMutexInitializer(statement.value)) {
          writer.line(`pthread_mutex_t v_${statement.name};`, depth);
          writer.line(`pthread_mutex_init(&v_${statement.name}, NULL);`, depth);
          return;
        }
        const declaration = `${cTypeOf(type)} v_${statement.name}`;
        writer.line(
          statement.value
            ? `${declaration} = ${this.expression(statement.value)};`
            : `${declaration};`,
          depth,
        );
        return;
      }
      case "expression":
        writer.line(`${this.expression(statement.expression)};`, depth);
        return;
      case "return":
        writer.line(
          statement.value ? `return ${this.expression(statement.value)};` : "return;",
          depth,
        );
        return;
      case "if":
        this.writeIf(statement, depth, writer);
        return;
      case "while":
        this.writeWhile(statement, depth, writer);
        return;
      case "forEach":
        this.writeForEach(statement, depth, writer);
        return;
      case "block":
        this.writeBlock(statement, depth, writer);
        return;
      case "fn":
        this.error("nested function declarations are not supported", statement.span);
        return;
      case "interface":
        return;
      case "enum":
        return;
      case "import":
        return;
      case "typeAlias":
        return;
    }
  }

  private writeIf(statement: IfStatement, depth: number, writer: Writer): void {
    writer.line(`if (${this.expression(statement.condition)}) {`, depth);
    for (const inner of statement.thenBranch.statements) {
      this.statement(inner, depth + 1, writer);
    }
    writer.line("}", depth);
    if (statement.elseBranch) {
      writer.line("else {", depth);
      if (statement.elseBranch.kind === "block") {
        for (const inner of statement.elseBranch.statements) {
          this.statement(inner, depth + 1, writer);
        }
      } else {
        this.statement(statement.elseBranch, depth + 1, writer);
      }
      writer.line("}", depth);
    }
  }

  private writeWhile(statement: WhileStatement, depth: number, writer: Writer): void {
    writer.line(`while (${this.expression(statement.condition)}) {`, depth);
    for (const inner of statement.body.statements) {
      this.statement(inner, depth + 1, writer);
    }
    writer.line("}", depth);
  }

  // Lowers `for (let x of collection)` to an index loop over the runtime
  // representation of Vec, Set (items) or Map (keys).
  private writeForEach(statement: ForEachStatement, depth: number, writer: Writer): void {
    const iterable = substitute(this.types.get(statement.iterable) ?? ERROR_TYPE, this.mapping);
    const temp = this.temporary("v_iter");
    let element: Type | undefined;
    if (iterable.kind === "vec" || iterable.kind === "set") element = iterable.inner;
    if (iterable.kind === "map") element = iterable.key;
    writer.line("{", depth);
    writer.line(`${cTypeOf(iterable)} ${temp} = ${this.expression(statement.iterable)};`, depth + 1);
    writer.line(`for (long i = 0; i < ${temp}->length; i++) {`, depth + 1);
    const access = iterable.kind === "map" ? `${temp}->keys[i]` : `${temp}->items[i]`;
    writer.line(`${cTypeOf(element)} v_${statement.name} = ${access};`, depth + 2);
    for (const inner of statement.body.statements) {
      this.statement(inner, depth + 2, writer);
    }
    writer.line("}", depth + 1);
    writer.line("}", depth);
  }

  private writeBlock(block: BlockStatement, depth: number, writer: Writer): void {
    writer.line("{", depth);
    for (const inner of block.statements) this.statement(inner, depth + 1, writer);
    writer.line("}", depth);
  }

  // ----------------------------------------------------------- expressions

  private expression(expression: Expression): string {
    switch (expression.kind) {
      case "number": {
        const text = String(expression.value);
        // Keep C from doing integer arithmetic (e.g. 1 / 2).
        return /[.eE]/.test(text) ? text : `${text}.0`;
      }
      case "string":
        return cStringLiteral(expression.value);
      case "boolean":
        return expression.value ? "true" : "false";
      case "identifier": {
        const captured = this.captureEnv?.get(expression.name);
        if (captured) return captured;
        const variant = this.variantInfo.get(expression.name);
        if (variant) {
          if (variant.hasPayload) {
            this.error(`variant '${expression.name}' must be called with a payload`, expression.span);
            return "0";
          }
          const type = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
          if (type.kind !== "enum" || type.args.some((arg) => arg.kind === "error")) {
            this.error(`cannot infer the type of '${expression.name}'`, expression.span);
            return "0";
          }
          return `((${structName(type)}){ .tag = ${variant.index} })`;
        }
        if (this.functionDecls.has(expression.name)) {
          this.error(
            `functions are not first-class values in the C backend yet ('${expression.name}')`,
            expression.span,
          );
          return "0";
        }
        return `v_${expression.name}`;
      }
      case "binary":
        return this.binary(expression);
      case "unary": {
        const operand = this.expression(expression.operand);
        return `(${expression.operator}${operand})`;
      }
      case "call":
        return this.call(expression);
      case "member": {
        if (expression.object.kind === "identifier" && expression.object.name === "ui") {
          this.error("ui functions can only be called", expression.span);
          return "0";
        }
        const objectType = substitute(
          this.types.get(expression.object) ?? ERROR_TYPE,
          this.mapping,
        );
        if (objectType.kind === "mutex") {
          this.error("mutex methods can only be called", expression.span);
          return "0";
        }
        return `${this.expression(expression.object)}.v_${expression.property}`;
      }
      case "object": {
        const type = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
        const name = type.kind === "interface" ? structName(type) : "S_error";
        const parts: string[] = [];
        const provided = new Set<string>();
        for (const field of expression.fields) {
          provided.add(field.name);
          parts.push(`.v_${field.name} = ${this.expression(field.value)}`);
        }
        // Omitted optional fields get their zero value, never uninitialized
        // memory (an absent optional string must be "", not NULL).
        const declaration = this.interfaceDecls.get(expression.typeName);
        if (declaration) {
          for (const field of declaration.fields) {
            if (provided.has(field.name) || !field.optional) continue;
            const fieldType = this.types.get(field);
            parts.push(`.v_${field.name} = ${fieldType?.kind === "string" ? '""' : "{ 0 }"}`);
          }
        }
        return `((${name}){ ${parts.join(", ")} })`;
      }
      case "match":
        return this.match(expression);
      case "try":
        return this.tryExpression(expression);
      case "arrow":
        return this.arrowValue(expression);
      case "error":
        return "0";
    }
  }

  private call(expression: Extract<Expression, { kind: "call" }>): string {
    if (expression.callee.kind === "identifier" && expression.callee.name === "print") {
      return this.print(expression);
    }
    if (
      expression.callee.kind === "member" &&
      expression.callee.object.kind === "identifier" &&
      expression.callee.object.name === "thread"
    ) {
      return this.threadCall(expression, expression.callee.property);
    }
    if (
      expression.callee.kind === "member" &&
      expression.callee.object.kind === "identifier" &&
      expression.callee.object.name === "ui"
    ) {
      return this.uiCall(expression, expression.callee.property);
    }
    if (
      expression.callee.kind === "member" &&
      (expression.callee.property === "lock" || expression.callee.property === "unlock")
    ) {
      const objectType = substitute(
        this.types.get(expression.callee.object) ?? ERROR_TYPE,
        this.mapping,
      );
      if (objectType.kind === "mutex") {
        return `pthread_mutex_${expression.callee.property}(&${this.expression(expression.callee.object)})`;
      }
    }
    if (expression.callee.kind === "identifier" && expression.callee.name === "arc") {
      const type = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
      if (type.kind === "arc") {
        const value = expression.args[0] ? this.expression(expression.args[0]) : "0";
        return `v_arc_new_${mangleType(type)}(${value})`;
      }
    }
    if (
      expression.callee.kind === "member" &&
      (expression.callee.property === "clone" ||
        expression.callee.property === "get" ||
        expression.callee.property === "drop")
    ) {
      const objectType = substitute(
        this.types.get(expression.callee.object) ?? ERROR_TYPE,
        this.mapping,
      );
      if (objectType.kind === "arc") {
        const suffix = mangleType(objectType);
        const receiver = this.expression(expression.callee.object);
        if (expression.callee.property === "clone") return `v_arc_clone_${suffix}(${receiver})`;
        if (expression.callee.property === "get") return `v_arc_get_${suffix}(${receiver})`;
        return `v_arc_drop_${suffix}(${receiver})`;
      }
    }
    if (expression.callee.kind === "identifier" && expression.callee.name === "channel") {
      const type = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
      if (type.kind === "channel") {
        if (type.inner.kind === "error") {
          this.error("cannot infer the channel element type", expression.span);
          return "0";
        }
        return `v_channel_new_${mangleType(type)}()`;
      }
    }
    if (
      expression.callee.kind === "member" &&
      (expression.callee.property === "send" || expression.callee.property === "receive")
    ) {
      const objectType = substitute(
        this.types.get(expression.callee.object) ?? ERROR_TYPE,
        this.mapping,
      );
      if (objectType.kind === "channel") {
        const suffix = mangleType(objectType);
        const receiver = this.expression(expression.callee.object);
        if (expression.callee.property === "send") {
          const value = expression.args[0] ? this.expression(expression.args[0]) : "0";
          return `v_channel_send_${suffix}(${receiver}, ${value})`;
        }
        return `v_channel_receive_${suffix}(${receiver})`;
      }
    }
    if (expression.callee.kind === "identifier" && expression.callee.name === "vec") {
      const type = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
      if (type.kind === "vec") {
        if (type.inner.kind === "error") {
          this.error("cannot infer the vec element type", expression.span);
          return "0";
        }
        return `v_vec_new_${mangleType(type)}()`;
      }
    }
    if (
      expression.callee.kind === "member" &&
      (expression.callee.property === "push" ||
        expression.callee.property === "get" ||
        expression.callee.property === "set" ||
        expression.callee.property === "length" ||
        expression.callee.property === "join" ||
        expression.callee.property === "reverse" ||
        expression.callee.property === "contains" ||
        expression.callee.property === "indexOf" ||
        expression.callee.property === "slice" ||
        expression.callee.property === "some" ||
        expression.callee.property === "every" ||
        expression.callee.property === "removeAt")
    ) {
      const objectType = substitute(
        this.types.get(expression.callee.object) ?? ERROR_TYPE,
        this.mapping,
      );
      if (objectType.kind === "vec") {
        const suffix = mangleType(objectType);
        const receiver = this.expression(expression.callee.object);
        if (expression.callee.property === "join") {
          const separator = this.temporary("v_sep");
          const joined = this.temporary("v_joined");
          const arg = expression.args[0] ? this.expression(expression.args[0]) : '""';
          return `({ V_${suffix} v_in = ${receiver}; const char *${separator} = ${arg}; const char *${joined} = ""; for (long i = 0; i < v_in->length; i++) { if (i > 0) ${joined} = vela_concat(${joined}, ${separator}); ${joined} = vela_concat(${joined}, v_in->items[i]); } ${joined}; })`;
        }
        if (expression.callee.property === "reverse") {
          return `({ V_${suffix} v = ${receiver}; for (long i = 0; i < v->length / 2; i++) { ${cTypeOf(objectType.inner)} v_tmp = v->items[i]; v->items[i] = v->items[v->length - 1 - i]; v->items[v->length - 1 - i] = v_tmp; } })`;
        }
        if (expression.callee.property === "contains" || expression.callee.property === "indexOf") {
          const key = this.temporary("v_key");
          const found = this.temporary("v_found");
          const arg = expression.args[0] ? this.expression(expression.args[0]) : "0";
          const equals = this.keyEquals(objectType.inner, "v->items[i]", key);
          const result =
            expression.callee.property === "contains" ? `${found} >= 0` : found;
          return `({ V_${suffix} v = ${receiver}; ${cTypeOf(objectType.inner)} ${key} = ${arg}; double ${found} = -1; for (long i = 0; i < v->length; i++) { if (${equals}) { ${found} = (double)i; break; } } ${result}; })`;
        }
        if (expression.callee.property === "slice") {
          const begin = this.temporary("v_begin");
          const finish = this.temporary("v_finish");
          const out = this.temporary("v_out");
          const start = expression.args[0] ? this.expression(expression.args[0]) : "0";
          const end = expression.args[1] ? this.expression(expression.args[1]) : "0";
          return `({ V_${suffix} v = ${receiver}; long ${begin} = (long)(${start}); if (${begin} < 0) ${begin} = 0; long ${finish} = (long)(${end}); if (${finish} > v->length) ${finish} = v->length; V_${suffix} ${out} = v_vec_new_${suffix}(); for (long i = ${begin}; i < ${finish}; i++) { v_vec_push_${suffix}(${out}, v->items[i]); } ${out}; })`;
        }
        if (expression.callee.property === "some" || expression.callee.property === "every") {
          const fn = this.temporary("v_f");
          const outcome = this.temporary("v_result");
          const closureArg = expression.args[0];
          const closure = closureArg ? this.expression(closureArg) : "0";
          const closureType = closureArg
            ? substitute(this.types.get(closureArg) ?? ERROR_TYPE, this.mapping)
            : ERROR_TYPE;
          const isSome = expression.callee.property === "some";
          const initial = isSome ? "false" : "true";
          const condition = isSome
            ? `${fn}.fn(${fn}.env, v->items[i])`
            : `!${fn}.fn(${fn}.env, v->items[i])`;
          const next = isSome ? "true" : "false";
          return `({ V_${suffix} v = ${receiver}; ${cTypeOf(closureType)} ${fn} = ${closure}; bool ${outcome} = ${initial}; for (long i = 0; i < v->length; i++) { if (${condition}) { ${outcome} = ${next}; break; } } ${outcome}; })`;
        }
        if (expression.callee.property === "push") {
          const value = expression.args[0] ? this.expression(expression.args[0]) : "0";
          return `v_vec_push_${suffix}(${receiver}, ${value})`;
        }
        if (expression.callee.property === "get") {
          const index = expression.args[0] ? this.expression(expression.args[0]) : "0";
          return `v_vec_get_${suffix}(${receiver}, ${index})`;
        }
        if (expression.callee.property === "set") {
          const index = expression.args[0] ? this.expression(expression.args[0]) : "0";
          const value = expression.args[1] ? this.expression(expression.args[1]) : "0";
          return `v_vec_set_${suffix}(${receiver}, ${index}, ${value})`;
        }
        if (expression.callee.property === "removeAt") {
          const index = expression.args[0] ? this.expression(expression.args[0]) : "0";
          return `v_vec_remove_at_${suffix}(${receiver}, ${index})`;
        }
        return `v_vec_length_${suffix}(${receiver})`;
      }
    }
    if (
      expression.callee.kind === "member" &&
      (expression.callee.property === "map" ||
        expression.callee.property === "filter" ||
        expression.callee.property === "reduce" ||
        expression.callee.property === "find" ||
        expression.callee.property === "sort")
    ) {
      const objectType = substitute(
        this.types.get(expression.callee.object) ?? ERROR_TYPE,
        this.mapping,
      );
      if (objectType.kind === "vec") {
        const source = objectType;
        const suffix = mangleType(source);
        const element = cTypeOf(source.inner);
        const closureArg =
          expression.callee.property === "reduce" ? expression.args[1] : expression.args[0];
        const closureType = closureArg
          ? substitute(this.types.get(closureArg) ?? ERROR_TYPE, this.mapping)
          : ERROR_TYPE;
        const inTemp = this.temporary("v_in");
        const fnTemp = this.temporary("v_f");
        const setup = `${cTypeOf(source)} ${inTemp} = ${this.expression(expression.callee.object)}; ${cTypeOf(closureType)} ${fnTemp} = ${closureArg ? this.expression(closureArg) : "0"};`;

        if (expression.callee.property === "map") {
          const result = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
          if (result.kind !== "vec") {
            this.error("map must return a Vec", expression.span);
            return "0";
          }
          const outSuffix = mangleType(result);
          const out = this.temporary("v_out");
          return `({ ${setup} ${cTypeOf(result)} ${out} = v_vec_new_${outSuffix}(); for (long i = 0; i < ${inTemp}->length; i++) { v_vec_push_${outSuffix}(${out}, ${fnTemp}.fn(${fnTemp}.env, ${inTemp}->items[i])); } ${out}; })`;
        }
        if (expression.callee.property === "filter") {
          const out = this.temporary("v_out");
          return `({ ${setup} ${cTypeOf(source)} ${out} = v_vec_new_${suffix}(); for (long i = 0; i < ${inTemp}->length; i++) { if (${fnTemp}.fn(${fnTemp}.env, ${inTemp}->items[i])) { v_vec_push_${suffix}(${out}, ${inTemp}->items[i]); } } ${out}; })`;
        }
        if (expression.callee.property === "reduce") {
          const result = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
          const accumulator = this.temporary("v_acc");
          const initial = expression.args[0] ? this.expression(expression.args[0]) : "0";
          return `({ ${setup} ${cTypeOf(result)} ${accumulator} = ${initial}; for (long i = 0; i < ${inTemp}->length; i++) { ${accumulator} = ${fnTemp}.fn(${fnTemp}.env, ${accumulator}, ${inTemp}->items[i]); } ${accumulator}; })`;
        }
        if (expression.callee.property === "find") {
          const found = this.temporary("v_found");
          return `({ ${setup} ${element} ${found} = { 0 }; for (long i = 0; i < ${inTemp}->length; i++) { if (${fnTemp}.fn(${fnTemp}.env, ${inTemp}->items[i])) { ${found} = ${inTemp}->items[i]; break; } } ${found}; })`;
        }
        return `({ ${setup} for (long i = 1; i < ${inTemp}->length; i++) { ${element} v_key = ${inTemp}->items[i]; long j = i - 1; while (j >= 0 && ${fnTemp}.fn(${fnTemp}.env, ${inTemp}->items[j], v_key) > 0) { ${inTemp}->items[j + 1] = ${inTemp}->items[j]; j--; } ${inTemp}->items[j + 1] = v_key; } })`;
      }
    }
    if (
      expression.callee.kind === "member" &&
      (expression.callee.property === "insert" ||
        expression.callee.property === "contains" ||
        expression.callee.property === "remove" ||
        expression.callee.property === "get" ||
        expression.callee.property === "length")
    ) {
      const objectType = substitute(
        this.types.get(expression.callee.object) ?? ERROR_TYPE,
        this.mapping,
      );
      const receiver = this.expression(expression.callee.object);
      const arg0 = expression.args[0] ? this.expression(expression.args[0]) : "0";
      const arg1 = expression.args[1] ? this.expression(expression.args[1]) : "0";
      if (objectType.kind === "map") {
        const suffix = mangleType(objectType);
        if (expression.callee.property === "insert") {
          return `v_map_insert_${suffix}(${receiver}, ${arg0}, ${arg1})`;
        }
        if (expression.callee.property === "get") {
          return `v_map_get_${suffix}(${receiver}, ${arg0})`;
        }
        if (expression.callee.property === "contains") {
          return `v_map_contains_${suffix}(${receiver}, ${arg0})`;
        }
        if (expression.callee.property === "remove") {
          return `v_map_remove_${suffix}(${receiver}, ${arg0})`;
        }
        return `v_map_length_${suffix}(${receiver})`;
      }
      if (objectType.kind === "set") {
        const suffix = mangleType(objectType);
        if (expression.callee.property === "insert") {
          return `v_set_insert_${suffix}(${receiver}, ${arg0})`;
        }
        if (expression.callee.property === "contains") {
          return `v_set_contains_${suffix}(${receiver}, ${arg0})`;
        }
        if (expression.callee.property === "remove") {
          return `v_set_remove_${suffix}(${receiver}, ${arg0})`;
        }
        return `v_set_length_${suffix}(${receiver})`;
      }
    }
    if (expression.callee.kind === "member") {
      const objectType = substitute(
        this.types.get(expression.callee.object) ?? ERROR_TYPE,
        this.mapping,
      );
      if (objectType.kind === "string") {
        const lowered = this.stringMethod(expression);
        if (lowered !== null) return lowered;
      }
      if (objectType.kind === "enum") {
        const lowered = this.enumMethod(expression, objectType);
        if (lowered !== null) return lowered;
      }
    }
    if (expression.callee.kind === "identifier" && expression.callee.name === "map") {
      const type = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
      if (type.kind === "map") {
        if (type.key.kind === "error" || type.value.kind === "error") {
          this.error("cannot infer the map types", expression.span);
          return "0";
        }
        return `v_map_new_${mangleType(type)}()`;
      }
    }
    if (expression.callee.kind === "identifier" && expression.callee.name === "set") {
      const type = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
      if (type.kind === "set") {
        if (type.inner.kind === "error") {
          this.error("cannot infer the set element type", expression.span);
          return "0";
        }
        return `v_set_new_${mangleType(type)}()`;
      }
    }
    if (expression.callee.kind === "identifier" && expression.callee.name === "mutex") {
      this.error("mutex() can only initialize a variable", expression.span);
      return "0";
    }
    if (expression.callee.kind === "identifier") {
      const variant = this.variantInfo.get(expression.callee.name);
      if (variant) {
        const type = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
        if (type.kind !== "enum") {
          this.error(`cannot infer the type of '${expression.callee.name}'`, expression.span);
          return "0";
        }
        const payload = expression.args[0];
        if (variant.hasPayload) {
          const value = payload ? this.expression(payload) : "0";
          return `((${structName(type)}){ .tag = ${variant.index}, .data = { .v_${variant.name} = ${value} } })`;
        }
        return `((${structName(type)}){ .tag = ${variant.index} })`;
      }
    }
    if (expression.callee.kind === "identifier" && !this.functionDecls.has(expression.callee.name)) {
      const args = expression.args.map((arg) => this.expression(arg));
      const span = expression.span;
      switch (expression.callee.name) {
        case "readFile":
          return `vela_read_file(${args[0] ?? '""'})`;
        case "readDir": {
          const vecType = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
          if (vecType.kind !== "vec") {
            this.error("readDir must return a Vec", expression.span);
            return "0";
          }
          const suffix = mangleType(vecType);
          const path = args[0] ?? '""';
          return `({ V_${suffix} v = v_vec_new_${suffix}(); DIR *d = opendir(${path}); if (d) { struct dirent *e; while ((e = readdir(d)) != NULL) { if (strcmp(e->d_name, ".") != 0 && strcmp(e->d_name, "..") != 0) { v_vec_push_${suffix}(v, strdup(e->d_name)); } } closedir(d); } v; })`;
        }
        case "writeFile":
          return `vela_write_file(${args[0] ?? '""'}, ${args[1] ?? '""'})`;
        case "exists":
          return `vela_file_exists(${args[0] ?? '""'})`;
        case "isDir":
          return `vela_is_dir(${args[0] ?? '""'})`;
        case "readLine":
          return "vela_read_line()";
        case "readAll":
          return "vela_read_all()";
        case "write":
          return `vela_write(${args[0] ?? '""'})`;
        case "ewrite":
          return `vela_write_err(${args[0] ?? '""'})`;
        case "flush":
          return "vela_flush()";
        case "eprint":
          return `vela_eprint(${args[0] ?? '""'})`;
        case "exit":
          return `exit((int)(${args[0] ?? "0"}))`;
        case "argCount":
          return "vela_arg_count()";
        case "args":
          return `vela_arg(${args[0] ?? "0"})`;
        case "now":
          return "vela_now()";
        case "sleep":
          return `vela_sleep(${args[0] ?? "0"})`;
        case "listen":
          return `vela_tcp_listen((int)(${args[0] ?? "0"}))`;
        case "connect":
          return `vela_tcp_connect((int)(${args[0] ?? "0"}))`;
        case "accept":
          return `vela_tcp_accept(${args[0] ?? "0"})`;
        case "send":
          return `vela_tcp_send(${args[0] ?? "0"}, ${args[1] ?? '""'})`;
        case "receive":
          return `vela_tcp_receive(${args[0] ?? "0"})`;
        case "close":
          return `vela_tcp_close(${args[0] ?? "0"})`;
        case "spawn":
          return `vela_process_spawn(${args[0] ?? '""'})`;
        case "wait":
          return `vela_process_wait(${args[0] ?? "0"})`;
        case "kill":
          return `vela_process_kill(${args[0] ?? "0"})`;
        case "stringLength":
          return `vela_string_length(${args[0] ?? '""'})`;
        case "substring":
          return `vela_substring(${args[0] ?? '""'}, ${args[1] ?? "0"}, ${args[2] ?? "0"})`;
        case "find":
          return `vela_find(${args[0] ?? '""'}, ${args[1] ?? '""'})`;
        case "trim":
          return `vela_trim(${args[0] ?? '""'})`;
        case "parseNumber":
          return `vela_parse_number(${args[0] ?? '""'})`;
        case "getenv":
          return `vela_getenv(${args[0] ?? '""'})`;
        case "setEnv":
          return `vela_setenv(${args[0] ?? '""'}, ${args[1] ?? '""'})`;
        case "toString":
          return `vela_number_to_string(${args[0] ?? "0"})`;
        case "lowercase":
          return `vela_lowercase(${args[0] ?? '""'})`;
        case "ptyOpen":
          return "vela_pty_open()";
        case "ptySpawn":
          return `vela_pty_spawn(${args[0] ?? "0"}, ${args[1] ?? '""'})`;
        case "ptyRead":
          return `vela_pty_read(${args[0] ?? "0"})`;
        case "ptyWrite":
          return `vela_pty_write(${args[0] ?? "0"}, ${args[1] ?? '""'})`;
        case "ptyClose":
          return `vela_pty_close(${args[0] ?? "0"})`;
        case "parseJson":
          return `vela_json_parse(${args[0] ?? '""'})`;
        case "stringifyJson":
          return `vela_json_stringify(${args[0] ?? "0"})`;
        case "jsonKind":
          return `vela_json_kind(${args[0] ?? "0"})`;
        case "jsonGet":
          return `vela_json_get(${args[0] ?? "0"}, ${args[1] ?? '""'})`;
        case "jsonAt":
          return `vela_json_at(${args[0] ?? "0"}, ${args[1] ?? "0"})`;
        case "jsonLength":
          return `vela_json_length(${args[0] ?? "0"})`;
        case "jsonString":
          return `vela_json_string(${args[0] ?? "0"})`;
        case "jsonNumber":
          return `vela_json_number(${args[0] ?? "0"})`;
        case "jsonBool":
          return `vela_json_bool(${args[0] ?? "0"})`;
        case "jsonText":
          return `vela_json_text(${args[0] ?? '""'})`;
        case "jsonNumberValue":
          return `vela_json_number_value(${args[0] ?? "0"})`;
        case "jsonBoolValue":
          return `vela_json_bool_value(${args[0] ?? "false"})`;
        case "jsonNullValue":
          return "vela_json_null_value()";
        case "jsonArrayValue":
          return "vela_json_array_value()";
        case "jsonObjectValue":
          return "vela_json_object_value()";
        case "jsonAppend":
          return `vela_json_append(${args[0] ?? "0"}, ${args[1] ?? "0"})`;
        case "jsonInsert":
          return `vela_json_insert(${args[0] ?? "0"}, ${args[1] ?? '""'}, ${args[2] ?? "0"})`;
        case "abs":
          return `vela_math_abs(${args[0] ?? "0"})`;
        case "min":
          return `vela_math_min(${args[0] ?? "0"}, ${args[1] ?? "0"})`;
        case "max":
          return `vela_math_max(${args[0] ?? "0"}, ${args[1] ?? "0"})`;
        case "floor":
          return `vela_math_floor(${args[0] ?? "0"})`;
        case "ceil":
          return `vela_math_ceil(${args[0] ?? "0"})`;
        case "round":
          return `vela_math_round(${args[0] ?? "0"})`;
        case "sqrt":
          return `vela_math_sqrt(${args[0] ?? "0"})`;
        case "pow":
          return `vela_math_pow(${args[0] ?? "0"}, ${args[1] ?? "0"})`;
        case "random":
          return "vela_math_random()";
        case "sha256":
          return `vela_sha256(${args[0] ?? '""'})`;
        case "randomBytes":
          return `vela_random_bytes(${args[0] ?? "0"})`;
        case "panic":
          return `vela_panic(${args[0] ?? '""'}, ${cStringLiteral(this.file)}, ${span.line}.0, ${span.column}.0)`;
        case "append":
          return `vela_append_file(${args[0] ?? '""'}, ${args[1] ?? '""'})`;
        case "mkdir":
          return `vela_mkdir(${args[0] ?? '""'})`;
        case "remove":
          return `vela_remove(${args[0] ?? '""'})`;
        case "rename":
          return `vela_rename(${args[0] ?? '""'}, ${args[1] ?? '""'})`;
        case "stat":
          return `vela_stat(${args[0] ?? '""'})`;
        case "statExists":
          return `vela_stat_exists(${args[0] ?? "0"})`;
        case "statIsDir":
          return `vela_stat_is_dir(${args[0] ?? "0"})`;
        case "statSize":
          return `vela_stat_size(${args[0] ?? "0"})`;
        case "statModified":
          return `vela_stat_modified(${args[0] ?? "0"})`;
        case "compileRegex":
          return `vela_regex_compile(${args[0] ?? '""'})`;
        case "regexValid":
          return `vela_regex_valid(${args[0] ?? "0"})`;
        case "regexMatches":
          return `vela_regex_matches(${args[0] ?? "0"}, ${args[1] ?? '""'})`;
        case "regexFind":
          return `vela_regex_find(${args[0] ?? "0"}, ${args[1] ?? '""'})`;
        case "regexReplace":
          return `vela_regex_replace(${args[0] ?? "0"}, ${args[1] ?? '""'}, ${args[2] ?? '""'})`;
      }
    }
    // Calls through a function value (for example a closure).
    if (
      expression.callee.kind !== "identifier" ||
      !this.functionDecls.has(expression.callee.name)
    ) {
      const calleeType = substitute(
        this.types.get(expression.callee) ?? ERROR_TYPE,
        this.mapping,
      );
      if (calleeType.kind === "function") {
        const args = expression.args.map((arg) => this.expression(arg)).join(", ");
        const temp = this.temporary("v_fn");
        return `({ ${cTypeOf(calleeType)} ${temp} = ${this.expression(expression.callee)}; ${temp}.fn(${temp}.env${args ? ", " + args : ""}); })`;
      }
    }
    if (expression.callee.kind !== "identifier") {
      this.error("only direct function calls are supported by the C backend", expression.span);
      return "0";
    }
    const declaration = this.functionDecls.get(expression.callee.name);
    if (!declaration) {
      this.error(`unknown function '${expression.callee.name}'`, expression.callee.span);
      return "0";
    }
    const fnType = this.types.get(declaration);
    const callMapping = new Map<string, Type>();
    if (fnType?.kind === "function") {
      fnType.params.forEach((param, i) => {
        const arg = expression.args[i];
        if (arg) inferType(param, this.typeOf(arg, this.mapping), callMapping);
      });
    }
    const key = this.functionName(declaration, this.completeMapping(declaration, callMapping));
    const args = expression.args.map((arg) => this.expression(arg)).join(", ");
    return `${key}(${args})`;
  }

  private binary(expression: Extract<Expression, { kind: "binary" }>): string {
    if (expression.operator === "=") {
      return `(${this.expression(expression.left)} = ${this.expression(expression.right)})`;
    }
    const left = this.expression(expression.left);
    const right = this.expression(expression.right);
    switch (expression.operator) {
      case "+": {
        const type = substitute(this.types.get(expression.left) ?? ERROR_TYPE, this.mapping);
        if (type.kind === "string") return `vela_concat(${left}, ${right})`;
        return `(${left} + ${right})`;
      }
      case "-":
      case "*":
      case "/":
      case "<":
      case "<=":
      case ">":
      case ">=":
      case "&&":
      case "||":
        return `(${left} ${expression.operator} ${right})`;
      case "%":
        return `fmod(${left}, ${right})`;
      case "==":
      case "!=": {
        const type = substitute(this.types.get(expression.left) ?? ERROR_TYPE, this.mapping);
        if (type.kind === "string") {
          const compare = expression.operator === "==" ? "==" : "!=";
          return `(strcmp(${left}, ${right}) ${compare} 0)`;
        }
        if (type.kind === "interface") {
          this.error("cannot compare interface values in the C backend", expression.span);
          return "false";
        }
        return `(${left} ${expression.operator} ${right})`;
      }
      default:
        this.error(`unknown operator '${expression.operator}'`, expression.span);
        return "0";
    }
  }

  private temporary(prefix: string): string {
    const name = `${prefix}_${this.temporaries}`;
    this.temporaries += 1;
    return name;
  }

  /** C name of a Vela value, honouring the captures of the current closure. */
  private nameFor(name: string): string {
    return this.captureEnv?.get(name) ?? `v_${name}`;
  }

  private registerClosure(arrow: ArrowFunction): number {
    const existing = this.closureIds.get(arrow);
    if (existing !== undefined) return existing;
    const id = this.closures.length;
    this.closureIds.set(arrow, id);
    const captures: ClosureCapture[] = [];
    for (const [name, identifier] of freeIdentifiers(arrow)) {
      if (this.functionDecls.has(name)) continue;
      const type = this.types.get(identifier);
      if (!type) continue;
      captures.push({ name, type });
    }
    this.closures.push({ id, arrow, captures });
    return id;
  }

  /** Env structs and lifted functions for every closure. */
  private emitClosures(writer: Writer): void {
    if (this.closures.length === 0) return;
    for (const closure of this.closures) {
      const name = `Env_${closure.id}`;
      if (closure.captures.length === 0) {
        writer.line(`typedef struct ${name} { char unused; } ${name};`);
      } else {
        writer.line(`typedef struct ${name} {`);
        for (const capture of closure.captures) {
          writer.line(`${cTypeOf(capture.type)} v_${capture.name};`, 1);
        }
        writer.line(`} ${name};`);
      }
    }
    for (const closure of this.closures) {
      writer.line(`${this.closureSignature(closure)};`);
    }
    for (const closure of this.closures) {
      this.emitClosure(closure, writer);
    }
  }

  private closureSignature(closure: ClosureInfo): string {
    const fnType = this.types.get(closure.arrow);
    const returnType = fnType?.kind === "function" ? cTypeOf(fnType.returnType) : "void";
    const params = closure.arrow.params.map((param, i) => {
      const type = fnType?.kind === "function" ? fnType.params[i] : undefined;
      return `${cTypeOf(type)} v_${param.name}`;
    });
    return `${returnType} v_closure_${closure.id}(void *raw${params.length > 0 ? `, ${params.join(", ")}` : ""})`;
  }

  private emitClosure(closure: ClosureInfo, writer: Writer): void {
    const arrow = closure.arrow;
    const env = `env_${closure.id}`;
    writer.line("");
    writer.line(`${this.closureSignature(closure)} {`);
    if (closure.captures.length === 0) {
      writer.line("  (void)raw;", 1);
    } else {
      writer.line(`  Env_${closure.id} *${env} = raw;`, 1);
    }
    const saved = this.captureEnv;
    const mapping = new Map<string, string>();
    for (const capture of closure.captures) {
      mapping.set(capture.name, `${env}->v_${capture.name}`);
    }
    this.captureEnv = mapping;
    if (arrow.body.kind === "block") {
      for (const statement of arrow.body.statements) this.statement(statement, 1, writer);
    } else {
      writer.line(`  return ${this.expression(arrow.body)};`, 1);
    }
    this.captureEnv = saved;
    writer.line("}");
  }

  private arrowValue(arrow: ArrowFunction): string {
    const id = this.closureIds.get(arrow) ?? this.registerClosure(arrow);
    const closure = this.closures[id];
    if (!closure) return "0";
    const type = substitute(this.types.get(arrow) ?? ERROR_TYPE, this.mapping);
    if (type.kind !== "function") {
      this.error("closure must have a function type", arrow.span);
      return "0";
    }
    const env = `env_${id}`;
    const assignments = closure.captures
      .map((capture) => `${env}->v_${capture.name} = ${this.nameFor(capture.name)};`)
      .join(" ");
    return `({ Env_${id} *${env} = malloc(sizeof *${env}); ${assignments} (${cTypeOf(type)}){ v_closure_${id}, ${env} }; })`;
  }

  private isMutexInitializer(value: Expression | undefined): boolean {
    return (
      value?.kind === "call" &&
      value.callee.kind === "identifier" &&
      value.callee.name === "mutex"
    );
  }

  /** Lowers `ui.*` calls to the SDL shim. */
  private uiCall(expression: Extract<Expression, { kind: "call" }>, property: string): string {
    const args = expression.args.map((arg) => this.expression(arg));
    const arg = (index: number, fallback: string): string => args[index] ?? fallback;
    switch (property) {
      case "window":
        return `vela_ui_window(${arg(0, "0")}, ${arg(1, "0")}, ${arg(2, '""')})`;
      case "frame":
        return `vela_ui_frame(${arg(0, "0")}, ${arg(1, "0")})`;
      case "rect":
        return `vela_ui_rect(${arg(0, "0")}, ${arg(1, "0")}, ${arg(2, "0")}, ${arg(3, "0")}, ${arg(4, "0")}, ${arg(5, "0")})`;
      case "rectA":
        return `vela_ui_rect_alpha(${arg(0, "0")}, ${arg(1, "0")}, ${arg(2, "0")}, ${arg(3, "0")}, ${arg(4, "0")}, ${arg(5, "0")}, ${arg(6, "255")})`;
      case "circle":
        return `vela_ui_circle(${arg(0, "0")}, ${arg(1, "0")}, ${arg(2, "0")}, ${arg(3, "0")}, ${arg(4, "0")})`;
      case "roundRect":
        return `vela_ui_round_rect(${arg(0, "0")}, ${arg(1, "0")}, ${arg(2, "0")}, ${arg(3, "0")}, ${arg(4, "0")}, ${arg(5, "0")}, ${arg(6, "0")})`;
      case "text":
        return `vela_ui_text_input(${arg(0, "0")})`;
      case "drawText":
        return `vela_ui_text(${arg(0, "0")}, ${arg(1, "0")}, ${arg(2, "0")}, ${arg(3, '""')}, ${arg(4, "0")})`;
      case "present":
        return `vela_ui_present(${arg(0, "0")})`;
      case "poll":
        return `vela_ui_poll(${arg(0, "0")})`;
      case "pixel":
        return `vela_ui_pixel(${arg(0, "0")}, ${arg(1, "0")}, ${arg(2, "0")})`;
      case "save":
        return `vela_ui_save(${arg(0, "0")}, ${arg(1, '""')})`;
      case "mouseX":
        return "vela_ui_mouse_x()";
      case "mouseY":
        return "vela_ui_mouse_y()";
      case "mouseDown":
        return "vela_ui_mouse_down()";
      case "width":
        return `vela_ui_width(${arg(0, "0")})`;
      case "height":
        return `vela_ui_height(${arg(0, "0")})`;
      case "key":
        return `vela_ui_key(${arg(0, "0")})`;
      default:
        this.error(`unknown ui operation '${property}'`, expression.span);
        return "0";
    }
  }

  /** Lowers string methods to the C helpers. */
  private stringMethod(expression: Extract<Expression, { kind: "call" }>): string | null {
    if (expression.callee.kind !== "member") return null;
    const property = expression.callee.property;
    const receiver = this.expression(expression.callee.object);
    const arg0 = expression.args[0] ? this.expression(expression.args[0]) : '""';
    const arg1 = expression.args[1] ? this.expression(expression.args[1]) : '""';
    if (property === "trim") return `vela_trim(${receiver})`;
    if (property === "contains") return `vela_string_contains(${receiver}, ${arg0})`;
    if (property === "startsWith") return `vela_string_starts_with(${receiver}, ${arg0})`;
    if (property === "endsWith") return `vela_string_ends_with(${receiver}, ${arg0})`;
    if (property === "replace") return `vela_string_replace(${receiver}, ${arg0}, ${arg1})`;
    if (property === "toUpper") return `vela_uppercase(${receiver})`;
    if (property === "toLower") return `vela_lowercase(${receiver})`;
    if (property === "parseInt") return `vela_parse_int(${receiver})`;
    if (property === "parseFloat") return `vela_parse_float(${receiver})`;
    if (property === "slice") {
      const start = expression.args[0] ? this.expression(expression.args[0]) : "0";
      const end = expression.args[1] ? this.expression(expression.args[1]) : "0";
      return `vela_string_slice(${receiver}, ${start}, ${end})`;
    }
    if (property === "split") {
      const result = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
      if (result.kind !== "vec") return null;
      const suffix = mangleType(result);
      const out = this.temporary("v_out");
      const cursor = this.temporary("v_cursor");
      const hit = this.temporary("v_hit");
      const piece = this.temporary("v_piece");
      const separator = this.temporary("v_sep");
      return `({ const char *${separator} = ${arg0}; V_${suffix} ${out} = v_vec_new_${suffix}(); const char *${cursor} = ${receiver}; const char *${hit}; while ((${hit} = strstr(${cursor}, ${separator})) != NULL) { size_t v_len = (size_t)(${hit} - ${cursor}); char *${piece} = malloc(v_len + 1); memcpy(${piece}, ${cursor}, v_len); ${piece}[v_len] = 0; v_vec_push_${suffix}(${out}, ${piece}); ${cursor} = ${hit} + strlen(${separator}); } v_vec_push_${suffix}(${out}, strdup(${cursor})); ${out}; })`;
    }
    return null;
  }

  /** Lowers Option/Result combinators on their tagged-union representation. */
  private enumMethod(
    expression: Extract<Expression, { kind: "call" }>,
    objectType: EnumType,
  ): string | null {
    if (expression.callee.kind !== "member") return null;
    const property = expression.callee.property;
    const result = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
    const inTemp = this.temporary("v_in");
    const setup = `${cTypeOf(objectType)} ${inTemp} = ${this.expression(expression.callee.object)};`;
    const some = this.variantInfo.get("Some")?.index ?? 0;
    const none = this.variantInfo.get("None")?.index ?? 1;
    const ok = this.variantInfo.get("Ok")?.index ?? 0;
    const err = this.variantInfo.get("Err")?.index ?? 1;

    if (objectType.name === "Option") {
      if (property === "okOr") {
        if (result.kind !== "enum") return "0";
        const arg = expression.args[0] ? this.expression(expression.args[0]) : "0";
        return `({ ${setup} ${structName(result)} v_out; if (${inTemp}.tag == ${some}) { v_out = ((${structName(result)}){ .tag = ${ok}, .data = { .v_Ok = ${inTemp}.data.v_Some } }); } else { v_out = ((${structName(result)}){ .tag = ${err}, .data = { .v_Err = ${arg} } }); } v_out; })`;
      }
      if (property === "unwrapOr") {
        const out = this.temporary("v_out");
        const fallback = expression.args[0] ? this.expression(expression.args[0]) : "0";
        return `({ ${setup} ${cTypeOf(result)} ${out} = ${fallback}; if (${inTemp}.tag == ${some}) { ${out} = ${inTemp}.data.v_Some; } ${out}; })`;
      }
      if (property === "map" || property === "andThen") {
        if (result.kind !== "enum") return "0";
        const closureArg = expression.args[0];
        const closure = closureArg ? this.expression(closureArg) : "0";
        const closureType = closureArg
          ? substitute(this.types.get(closureArg) ?? ERROR_TYPE, this.mapping)
          : ERROR_TYPE;
        const fn = this.temporary("v_f");
        const out = this.temporary("v_out");
        let value = `${fn}.fn(${fn}.env, ${inTemp}.data.v_Some)`;
        if (property === "map") {
          value = `((${structName(result)}){ .tag = ${some}, .data = { .v_Some = ${value} } })`;
        }
        return `({ ${setup} ${cTypeOf(closureType)} ${fn} = ${closure}; ${structName(result)} ${out}; if (${inTemp}.tag == ${some}) { ${out} = ${value}; } else { ${out} = ((${structName(result)}){ .tag = ${none} }); } ${out}; })`;
      }
    }
    if (objectType.name === "Result") {
      if (property === "isOk" || property === "isErr") {
        const tag = property === "isOk" ? ok : err;
        return `({ ${setup} ${inTemp}.tag == ${tag}; })`;
      }
      if (property === "unwrapOr" || property === "okOr") {
        const out = this.temporary("v_out");
        const fallback = expression.args[0] ? this.expression(expression.args[0]) : "0";
        return `({ ${setup} ${cTypeOf(result)} ${out} = ${fallback}; if (${inTemp}.tag == ${ok}) { ${out} = ${inTemp}.data.v_Ok; } ${out}; })`;
      }
      if (property === "mapErr") {
        if (result.kind !== "enum") return "0";
        const closureArg = expression.args[0];
        const closure = closureArg ? this.expression(closureArg) : "0";
        const closureType = closureArg
          ? substitute(this.types.get(closureArg) ?? ERROR_TYPE, this.mapping)
          : ERROR_TYPE;
        const fn = this.temporary("v_f");
        const out = this.temporary("v_out");
        return `({ ${setup} ${cTypeOf(closureType)} ${fn} = ${closure}; ${structName(result)} ${out}; if (${inTemp}.tag == ${ok}) { ${out} = ((${structName(result)}){ .tag = ${ok}, .data = { .v_Ok = ${inTemp}.data.v_Ok } }); } else { ${out} = ((${structName(result)}){ .tag = ${err}, .data = { .v_Err = ${fn}.fn(${fn}.env, ${inTemp}.data.v_Err) } }); } ${out}; })`;
      }
      if (property === "map" || property === "andThen") {
        if (result.kind !== "enum") return "0";
        const closureArg = expression.args[0];
        const closure = closureArg ? this.expression(closureArg) : "0";
        const closureType = closureArg
          ? substitute(this.types.get(closureArg) ?? ERROR_TYPE, this.mapping)
          : ERROR_TYPE;
        const fn = this.temporary("v_f");
        const out = this.temporary("v_out");
        let value = `${fn}.fn(${fn}.env, ${inTemp}.data.v_Ok)`;
        if (property === "map") {
          value = `((${structName(result)}){ .tag = ${ok}, .data = { .v_Ok = ${value} } })`;
        }
        return `({ ${setup} ${cTypeOf(closureType)} ${fn} = ${closure}; ${structName(result)} ${out}; if (${inTemp}.tag == ${ok}) { ${out} = ${value}; } else { ${out} = ((${structName(result)}){ .tag = ${err}, .data = { .v_Err = ${inTemp}.data.v_Err } }); } ${out}; })`;
      }
    }
    return null;
  }

  /** Lowers `thread.spawn`/`thread.join` to pthreads. */
  private threadCall(expression: Extract<Expression, { kind: "call" }>, property: string): string {
    if (property === "spawn") {
      const target = expression.args[0];
      if (!target || target.kind !== "identifier") {
        this.error("thread.spawn expects a named function", expression.span);
        return "0";
      }
      this.spawnTargets.add(target.name);
      const handle = this.temporary("v_thread");
      return `({ pthread_t ${handle}; pthread_create(&${handle}, NULL, v_thread_entry_${target.name}, NULL); ${handle}; })`;
    }
    if (property === "join") {
      const handle = expression.args[0];
      const value = handle ? this.expression(handle) : "0";
      return `pthread_join(${value}, NULL)`;
    }
    this.error(`unknown thread operation '${property}'`, expression.span);
    return "0";
  }

  /** Lowers `expr?` to a statement expression that early-returns on failure. */
  private tryExpression(expression: Extract<Expression, { kind: "try" }>): string {
    const valueType = substitute(this.types.get(expression.value) ?? ERROR_TYPE, this.mapping);
    const returnType = this.currentReturn;
    if (valueType.kind !== "enum" || returnType?.kind !== "enum") {
      this.error(
        "the '?' operator requires a function with an Option or Result return type",
        expression.span,
      );
      return "0";
    }
    const temp = this.temporary("v_try");
    const value = this.expression(expression.value);
    const declaration = `${cTypeOf(valueType)} ${temp} = ${value};`;
    if (valueType.name === "Result") {
      const errorIndex = this.variantInfo.get("Err")?.index ?? 1;
      const okIndex = this.variantInfo.get("Ok")?.index ?? 0;
      return `({ ${declaration} if (${temp}.tag == ${errorIndex}) { return ((${structName(returnType)}){ .tag = ${errorIndex}, .data = { .v_Err = ${temp}.data.v_Err } }); } ${temp}.data.v_Ok; })`;
    }
    const noneIndex = this.variantInfo.get("None")?.index ?? 1;
    const someIndex = this.variantInfo.get("Some")?.index ?? 0;
    return `({ ${declaration} if (${temp}.tag == ${noneIndex}) { return ((${structName(returnType)}){ .tag = ${noneIndex} }); } ${temp}.data.v_Some; })`;
  }

  private match(expression: MatchExpression): string {
    const valueType = substitute(this.types.get(expression.value) ?? ERROR_TYPE, this.mapping);
    const resultType = substitute(this.types.get(expression) ?? ERROR_TYPE, this.mapping);
    const subject = this.expression(expression.value);
    const temp = this.temporary("v_match");
    if (resultType.kind === "void") {
      return `{ ${cTypeOf(valueType)} ${temp} = ${subject}; ${this.matchChain(expression, temp, null)} }`;
    }
    const result = this.temporary("v_result");
    return `({ ${cTypeOf(valueType)} ${temp} = ${subject}; ${cTypeOf(resultType)} ${result}; ${this.matchChain(expression, temp, result)} ${result}; })`;
  }

  private matchChain(expression: MatchExpression, temp: string, result: string | null): string {
    let out = "";
    let index = 0;
    let wildcard: string | null = null;
    for (const arm of expression.arms) {
      if (arm.pattern.kind === "wildcard") {
        wildcard = this.matchBody(arm, result, temp);
        break;
      }
      const keyword = index === 0 ? "if" : "else if";
      out += `${keyword} (${this.patternCondition(arm.pattern, temp)}) { ${this.matchBody(arm, result, temp)} } `;
      index += 1;
    }
    if (wildcard !== null) {
      out += index > 0 ? `else { ${wildcard} }` : `{ ${wildcard} }`;
    }
    return out;
  }

  private matchBody(arm: MatchArm, result: string | null, temp: string): string {
    let prefix = "";
    if (arm.pattern.kind === "variant" && arm.pattern.binding !== undefined) {
      const type = substitute(this.types.get(arm.pattern) ?? ERROR_TYPE, this.mapping);
      prefix = `${cTypeOf(type)} v_${arm.pattern.binding} = ${temp}.data.v_${arm.pattern.name};`;
    }
    if (arm.body.kind !== "block") {
      const value = this.expression(arm.body);
      const core = result === null ? `${value};` : `${result} = ${value};`;
      return prefix === "" ? core : `{ ${prefix} ${core} }`;
    }
    const writer = new Writer();
    for (const statement of arm.body.statements) this.statement(statement, 0, writer);
    return `{ ${prefix} ${writer.toString().replace(/\n/g, " ")} }`;
  }

  private patternCondition(pattern: Pattern, temp: string): string {
    if (pattern.kind === "wildcard") return "true";
    if (pattern.kind === "variant") {
      return `(${temp}.tag == ${this.variantInfo.get(pattern.name)?.index ?? 0})`;
    }
    switch (pattern.type) {
      case "number":
        return `(${temp} == ${String(pattern.value)})`;
      case "bool":
        return `(${temp} == ${pattern.value ? "true" : "false"})`;
      case "string":
        return `(strcmp(${temp}, ${cStringLiteral(String(pattern.value))}) == 0)`;
    }
  }

  private print(expression: Extract<Expression, { kind: "call" }>): string {
    const arg = expression.args[0];
    if (!arg) return "0";
    const value = this.expression(arg);
    const type = substitute(this.types.get(arg) ?? ERROR_TYPE, this.mapping);
    switch (type.kind) {
      case "number":
        return `vela_print_number(${value})`;
      case "string":
        return `vela_print_string(${value})`;
      case "bool":
        return `vela_print_bool(${value})`;
      default:
        this.error("print only supports number, string and bool", expression.span);
        return "0";
    }
  }
}
