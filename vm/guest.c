/* Guest-side transport: fixed build operation, no host access or network. */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#define LIMIT (16u*1024*1024)
#define FILES 1024
#define HDR 512
static int disk;
static uint32_t offset=HDR;
static int read_exact(void *p,size_t n) {
    if(n>LIMIT+HDR-offset || pread(disk,p,n,offset)!=(ssize_t)n)return -1;
    offset+=(uint32_t)n;return 0;
}
static int safe_path(char *p) {
    if(!*p||*p=='/'||strchr(p,'\\')||strchr(p,':'))return 0;
    for(char *s=p;*s;){char *end=strchr(s,'/');size_t n=end?(size_t)(end-s):strlen(s);
        if(!n||(n==1&&s[0]=='.')||(n==2&&s[0]=='.'&&s[1]=='.'))return 0;
        if(!end)break;s=end+1;if(!*s)return 0;}
    return 1;
}
static int parents(char *path){for(char *p=path;*p;p++)if(*p=='/'){*p=0;if(mkdir(path,0700)&&errno!=EEXIST){*p='/';return -1;}*p='/';}return 0;}
static uint64_t now(void){struct timespec t;clock_gettime(CLOCK_MONOTONIC,&t);return (uint64_t)t.tv_sec*1000000000+t.tv_nsec;}
static int run(char *const a[]){pid_t p=fork();if(!p){execv(a[0],a);_exit(127);}if(p<0)return 255;int status;if(waitpid(p,&status,0)<0)return 255;return WIFEXITED(status)?WEXITSTATUS(status):128+WTERMSIG(status);}
static uint8_t header[HDR];
static void put32(unsigned i,uint32_t n){memcpy(header+i,&n,4);}
static void put64(unsigned i,uint64_t n){memcpy(header+i,&n,8);}
static uint32_t get32(unsigned i){uint32_t n;memcpy(&n,header+i,4);return n;}
static void finish(int status,uint32_t size,uint64_t compile,uint64_t runtime,int rc){memset(header,0,HDR);memcpy(header,"CFR1",4);put32(4,status);put32(8,size);put64(16,compile);put64(24,runtime);put32(32,rc);pwrite(disk,header,HDR,0);fsync(disk);close(disk);}
int main(void){
    disk=open("/dev/vdb",O_RDWR|O_SYNC);if(disk<0){perror("exchange disk");return 1;}
    if(pread(disk,header,HDR,0)!=HDR||memcmp(header,"CFQ1",4)){finish(1,0,0,0,0);return 1;}
    unsigned target=get32(4),run_native=get32(8),count=get32(12),path_len=get32(16);
    if(target>4||!count||count>FILES||!path_len||path_len>240){finish(1,0,0,0,0);return 1;}
    char path[241],dir[]="/tmp/cfide-XXXXXX";if(read_exact(path,path_len)||!mkdtemp(dir)||chdir(dir)){finish(1,0,0,0,0);return 1;}path[path_len]=0;
    if(strlen(path)!=path_len||!safe_path(path)){finish(1,0,0,0,0);return 1;}
    uint8_t buf[4096];
    for(unsigned i=0;i<count;i++){
        uint32_t lens[2];char name[241];if(read_exact(lens,sizeof lens)||!lens[0]||lens[0]>240||lens[1]>LIMIT||read_exact(name,lens[0]))goto invalid;
        name[lens[0]]=0;if(strlen(name)!=lens[0]||!safe_path(name)||parents(name))goto invalid;
        int fd=open(name,O_WRONLY|O_CREAT|O_EXCL,0600);if(fd<0)goto invalid;
        for(uint32_t left=lens[1];left;){unsigned n=left>sizeof buf?sizeof buf:left;if(read_exact(buf,n)||write(fd,buf,n)!=(ssize_t)n){close(fd);goto invalid;}left-=n;}close(fd);
    }
    char source[245];snprintf(source,sizeof source,"./%s",path);
    char *arch[]={"--target=wasm","--exe","--arch=rv64","--arch=x64","--arch=arm64"};
    char *args[]={"/usr/bin/cfabric",arch[target],target==0?"--wasm-names":target==1?"--stats":"-c","-o","/tmp/cfide-output",source,NULL};
    uint64_t start=now();int rc=run(args);uint64_t compile=now()-start,runtime=0;
    if(rc){finish(2,0,compile,0,rc);return 1;}
    int fd=open("/tmp/cfide-output",O_RDONLY);struct stat st;
    if(fd<0||fstat(fd,&st)||st.st_size<=0||st.st_size>LIMIT){if(fd>=0)close(fd);goto invalid;}
    offset=HDR;ssize_t n;while((n=read(fd,buf,sizeof buf))>0){if(pwrite(disk,buf,n,offset)!=n){close(fd);goto invalid;}offset+=(uint32_t)n;}close(fd);if(n<0)goto invalid;
    rc=0;if(target==1&&run_native){char *app[]={"/tmp/cfide-output",NULL};start=now();rc=run(app);runtime=now()-start;}
    finish(0,(uint32_t)st.st_size,compile,runtime,rc);return 0;
invalid: finish(1,0,0,0,0);return 1;
}
