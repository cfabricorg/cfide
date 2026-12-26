/* Guest-side transport: fixed build operation, no host access or network. */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/resource.h>
#include <sys/ioctl.h>
#include <linux/fs.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#include "targets.h"
#define LIMIT (16u*1024*1024)
#define FILES 1024
#define HDR 512
void cfide_sync_loop(int disk,int root,int block_device);
static int disk;
static uint32_t analysis_size;
#define LSP_LIMIT (8u*1024*1024)
static uint32_t offset=HDR;
static int read_exact(void *p,size_t n) {
    if(n>(20u*1024*1024+LIMIT)-offset || pread(disk,p,n,offset)!=(ssize_t)n)return -1;
    offset+=(uint32_t)n;return 0;
}
static int safe_path(char *p) {
    if(!*p||*p=='/'||strchr(p,'\\')||strchr(p,':'))return 0;
    for(char *s=p;*s;){char *end=strchr(s,'/');size_t n=end?(size_t)(end-s):strlen(s);
        if(!n||(n==1&&s[0]=='.')||(n==2&&s[0]=='.'&&s[1]=='.'))return 0;
        if(!end)break;
        s=end+1;if(!*s)return 0;}
    return 1;
}
static int parents(char *path){for(char *p=path;*p;p++)if(*p=='/'){*p=0;if(mkdir(path,0700)&&errno!=EEXIST){*p='/';return -1;}*p='/';}return 0;}
static uint64_t now(void){struct timespec t;clock_gettime(CLOCK_MONOTONIC,&t);return (uint64_t)t.tv_sec*1000000000+t.tv_nsec;}
/* The worker switches from build logging to program output at this boundary. */
static void program_start(void){fputs("\036CFIDE-RUN\037",stdout);fflush(stdout);}
static int run(char *const a[]){pid_t p=fork();if(!p){execv(a[0],a);_exit(127);}if(p<0)return 255;int status;if(waitpid(p,&status,0)<0)return 255;return WIFEXITED(status)?WEXITSTATUS(status):128+WTERMSIG(status);}
static uint8_t header[HDR];
static void put32(unsigned i,uint32_t n){memcpy(header+i,&n,4);}
static void put64(unsigned i,uint64_t n){memcpy(header+i,&n,8);}
static uint32_t get32(unsigned i){uint32_t n;memcpy(&n,header+i,4);return n;}
static void finish(int status,uint32_t size,uint64_t compile,uint64_t runtime,int rc){memset(header,0,HDR);memcpy(header,"CFR1",4);put32(4,status);put32(8,size);put64(16,compile);put64(24,runtime);put32(32,rc);put32(36,analysis_size);pwrite(disk,header,HDR,0);fsync(disk);close(disk);}
static int copy_file(const char *path,uint32_t size){
    uint8_t buf[4096];
    int fd=open(path,O_WRONLY|O_CREAT|O_EXCL,0600);
    if(fd<0)return -1;
    while(size){
        unsigned n=size>sizeof buf?sizeof buf:size;
        if(read_exact(buf,n)||write(fd,buf,n)!=(ssize_t)n){close(fd);return -1;}
        size-=n;
    }
    return close(fd);
}
static int read_project(unsigned count){
    if(count>FILES)return -1;
    unsigned remaining=LIMIT;
    for(unsigned i=0;i<count;i++){
        uint32_t lens[2];char name[241];if(read_exact(lens,sizeof lens)||!lens[0]||lens[0]>240||lens[1]>remaining||read_exact(name,lens[0]))return -1;
        remaining-=lens[1];
        name[lens[0]]=0;if(strlen(name)!=lens[0]||!safe_path(name)||parents(name))return -1;
        if(copy_file(name,lens[1]))return -1;
    }
    return 0;
}
// Append one bounded r2 transcript after the artifact. A failed analysis
// must never discard a successful build or prevent the program from running.
static uint32_t analyze(const struct preset *target){
    if(!target->r2[0])return 0;
    int fd=open("/var/analysis",O_CREAT|O_EXCL|O_RDWR,0600);
    if(fd<0)return 0;
    pid_t pid=fork();
    if(!pid){
        struct rlimit max={1048576,1048576};
        if(setrlimit(RLIMIT_FSIZE,&max)||dup2(fd,STDOUT_FILENO)<0)_exit(1);
        alarm(20);
        char *args[22]={"/usr/bin/r2"};
        unsigned i=0;
        while(target->r2[i]){args[i+1]=target->r2[i];i++;}
        args[i+1]=target->out;
        execv(args[0],args);
        _exit(127);
    }
    int status;
    uint32_t n=0;
    struct stat st;
    // Keep a full-size prefix if optional instruction JSON hit the cap.
    if(pid>0&&waitpid(pid,&status,0)==pid&&
            (status==0||(!fstat(fd,&st)&&st.st_size==1048576))&&lseek(fd,0,SEEK_SET)==0){
        uint8_t buf[4096];
        ssize_t len;
        while((len=read(fd,buf,sizeof buf))>0){
            if(pwrite(disk,buf,len,offset+n)!=len){n=0;break;}
            n+=len;
        }
    }
    close(fd);
    return n;
}
/* A bounded, read-only language-server session on the editor snapshot.
 * Nothing in the RPC transport is interpreted as shell commands. */
static int lsp(void){
    uint32_t size=get32(4);
    if(!size||size>LSP_LIMIT||mkdir("/project",0700)||chdir("/project")||
       read_project(get32(12))||copy_file("/tmp/cflsp-request",size))goto invalid;
    int in=open("/tmp/cflsp-request",O_RDONLY),out=open("/tmp/cflsp-response",O_CREAT|O_EXCL|O_RDWR,0600);
    if(in<0||out<0)goto invalid;
    pid_t pid=fork();
    if(!pid){
        struct rlimit max={LSP_LIMIT,LSP_LIMIT};
        if(setrlimit(RLIMIT_FSIZE,&max)||dup2(in,STDIN_FILENO)<0||dup2(out,STDOUT_FILENO)<0)_exit(1);
        alarm(30);
        execl("/usr/bin/cfabric","cfabric","lsp",(char *)NULL);
        _exit(127);
    }
    close(in);
    int status;
    struct stat st;
    if(pid<0||waitpid(pid,&status,0)!=pid||status!=0||fstat(out,&st)||st.st_size<=0||st.st_size>LSP_LIMIT||lseek(out,0,SEEK_SET)<0){close(out);goto invalid;}
    uint8_t buf[4096];ssize_t n;offset=HDR;
    while((n=read(out,buf,sizeof buf))>0){if(pwrite(disk,buf,n,offset)!=n){close(out);goto invalid;}offset+=(uint32_t)n;}
    close(out);if(n<0)goto invalid;
    finish(0,(uint32_t)st.st_size,0,0,0);return 0;
invalid: finish(1,0,0,0,0);return 1;
}
int main(int argc,char **argv){
    disk=open("/dev/vdb",O_RDWR|O_SYNC);if(disk<0){perror("exchange disk");return 1;}
    // A live request replaces the exchange disk from the emulator side while
    // this process is not running. Drop Linux block-cache pages before reading.
    if(argc==2&&!strcmp(argv[1],"--live")&&ioctl(disk,BLKFLSBUF,0)){
        perror("exchange cache");finish(1,0,0,0,0);return 1;
    }
    if(pread(disk,header,HDR,0)!=HDR)return 1;
    if(!memcmp(header,"CFL1",4))return lsp();
    if(!memcmp(header,"CFP1",4)){
        unsigned execute=get32(8),count=get32(12);
        char dir[]="/tmp/cfide-XXXXXX";
        if(!mkdtemp(dir)||chdir(dir)||read_project(count)){finish(1,0,0,0,1);return 1;}
        printf("CFIDE workspace: %s\n",dir);fflush(stdout);
        if(execute)program_start();
        char *args[]={"/usr/bin/cfpkg",execute?"run":"build",NULL};
        int rc=run(args);
        finish(rc?2:0,0,0,0,rc);return rc;
    }
    if(!memcmp(header,"CFS1",4)){
        uint32_t size=get32(4);
        if(size>LIMIT||mkdir("/project",0700)||chdir("/project")||read_project(get32(12))||
           (size&&copy_file("/tmp/program",size))){
            puts("Project import failed");
            return 1;
        }
        puts("Editor snapshot: /project");
        if(size)puts("Last build: /tmp/program");
        int root=open("/project",O_RDONLY|O_DIRECTORY|O_NOFOLLOW);
        pid_t sync=root>=0?fork():-1;
        if(sync==0){
            setsid();
            int devnull=open("/dev/null",O_RDWR);
            if(devnull>=0){dup2(devnull,STDIN_FILENO);dup2(devnull,STDOUT_FILENO);dup2(devnull,STDERR_FILENO);if(devnull>2)close(devnull);}
            cfide_sync_loop(disk,root,1);_exit(0);
        }
        if(root>=0)close(root);
        if(sync<0)puts("Project synchronization unavailable");
        close(disk);
        return 0;
    }
    int inspect=!memcmp(header,"CFA1",4);
    if(!inspect&&memcmp(header,"CFQ2",4)){finish(1,0,0,0,0);return 1;}
    unsigned mask=get32(4),run_native=get32(8),count=get32(12),path_len=get32(16);
    const struct preset *target=NULL;
    header[HDR-1]=0;
    for(size_t i=0;i<sizeof presets/sizeof *presets;i++)
        if(!strcmp(presets[i].id,(char *)header+20)){target=&presets[i];break;}
    // A separate inspector guest receives the exact Wasm bytes from the
    // build. Leave them in the exchange disk and append the usual transcript.
    int wasm=target&&!strncmp(target->id,"wasm/",5);
    if(inspect){
        uint32_t size=get32(4);
        if(!wasm||!size||size>LIMIT||copy_file(target->out,size))goto invalid;
        analysis_size=analyze(target);
        finish(0,size,0,0,0);return 0;
    }
    if(!target||(mask&~target->mask)||(run_native&&!target->native)||(!run_native&&!target->out)||!count||count>FILES||!path_len||path_len>240){finish(1,0,0,0,0);return 1;}
    char path[241],dir[]="/tmp/cfide-XXXXXX";if(read_exact(path,path_len)||!mkdtemp(dir)||chdir(dir)){finish(1,0,0,0,0);return 1;}path[path_len]=0;
    if(strlen(path)!=path_len||!safe_path(path)){finish(1,0,0,0,0);return 1;}
    uint8_t buf[4096];
    if(read_project(count))goto invalid;
    printf("CFIDE workspace: %s\n",dir);fflush(stdout);
    char source[245];snprintf(source,sizeof source,"./%s",path);
    char *args[10+sizeof flags/sizeof *flags];
    size_t narg=0;
    args[narg++]="/usr/bin/cfabric";
    for(size_t i=0;target->args[i];i++)args[narg++]=target->args[i];
    for(size_t i=0;i<sizeof flags/sizeof *flags;i++)
        if(mask&(1u<<i))args[narg++]=flags[i];
    args[narg++]="-I";args[narg++]=".";
    if(target->out){args[narg++]="-o";args[narg++]=target->out;}
    args[narg++]=source;args[narg]=NULL;
    if(!target->out)program_start();
    uint64_t start=now();int rc=run(args);uint64_t compile=now()-start,runtime=0;
    if(!target->out){finish(0,0,0,compile,rc);return 0;}
    if(rc){finish(2,0,compile,0,rc);return 1;}
    int fd=open(target->out,O_RDONLY);struct stat st;
    if(fd<0||fstat(fd,&st)||st.st_size<=0||st.st_size>LIMIT){if(fd>=0)close(fd);goto invalid;}
    offset=HDR;ssize_t n;while((n=read(fd,buf,sizeof buf))>0){if(pwrite(disk,buf,n,offset)!=n){close(fd);goto invalid;}offset+=(uint32_t)n;}close(fd);if(n<0)goto invalid;
    if(!wasm)analysis_size=analyze(target);
    rc=0;if(run_native){program_start();char *app[]={target->out,NULL};start=now();rc=run(app);runtime=now()-start;}
    finish(0,(uint32_t)st.st_size,compile,runtime,rc);return 0;
invalid: finish(1,0,0,0,0);return 1;
}
