/* Explicit bidirectional project snapshots over the existing exchange disk.
 * No shell commands, network, or paths outside the isolated guest project. */
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <linux/fs.h>
#include <unistd.h>

#define SYNC_HEADER 512u
#define SYNC_MAX (16u*1024u*1024u)
#define SYNC_DISK (36u*1024u*1024u)
#define SYNC_FILES 1024u
#define ABSENT UINT32_MAX

typedef struct { char path[241]; uint32_t oldlen,newlen; unsigned char *old,*data; } Change;
static int safe(const char *p){
    if(!*p||*p=='/'||strpbrk(p,"\\:<>?*|\""))return 0;
    for(const char *q=p;*q;q++)if((unsigned char)*q<32||(unsigned char)*q==127)return 0;
    while(*p){const char *q=strchr(p,'/');size_t n=q?(size_t)(q-p):strlen(p);
        if(!n||(n==1&&*p=='.')||(n==2&&!memcmp(p,"..",2))||p[n-1]=='.'||p[n-1]==' ')return 0;
        if(!q)return 1;
        p=q+1;
    }
    return 0;
}
static int parent(int root,const char *path,char name[241],int create){
    char copy[241];strcpy(copy,path);int fd=dup(root);if(fd<0)return -1;
    char *p=copy,*slash;
    while((slash=strchr(p,'/'))){*slash=0;
        if(create&&mkdirat(fd,p,0700)&&errno!=EEXIST){close(fd);return -1;}
        int next=openat(fd,p,O_RDONLY|O_DIRECTORY|O_NOFOLLOW);int err=errno;close(fd);if(next<0){errno=err;return -1;}fd=next;p=slash+1;
    }
    strcpy(name,p);return fd;
}
static int read_all(int fd,void *buf,size_t n){unsigned char *p=buf;while(n){ssize_t k=read(fd,p,n);if(k<=0)return -1;p+=k;n-=(size_t)k;}return 0;}
static int write_all(int fd,const void *buf,size_t n){const unsigned char *p=buf;while(n){ssize_t k=write(fd,p,n);if(k<=0)return -1;p+=k;n-=(size_t)k;}return 0;}
static int io(int disk,void *buf,size_t n,uint32_t *off,int out){
    if(*off>SYNC_DISK||n>SYNC_DISK-*off)return -1;
    ssize_t k=out?pwrite(disk,buf,n,*off):pread(disk,buf,n,*off);
    if(k!=(ssize_t)n)return -1;
    *off+=(uint32_t)n;return 0;
}
static int unchanged(const struct stat *a,const struct stat *b){
    return a->st_dev==b->st_dev&&a->st_ino==b->st_ino&&a->st_size==b->st_size&&
        a->st_mtim.tv_sec==b->st_mtim.tv_sec&&a->st_mtim.tv_nsec==b->st_mtim.tv_nsec&&
        a->st_ctim.tv_sec==b->st_ctim.tv_sec&&a->st_ctim.tv_nsec==b->st_ctim.tv_nsec;
}
static int snapshot(int disk,int dir,const char *prefix,uint32_t *off,uint32_t *count,uint32_t *total){
    int scan=openat(dir,".",O_RDONLY|O_DIRECTORY);if(scan<0)return -1;
    DIR *d=fdopendir(scan);if(!d){close(scan);return -1;}
    int rc=0;struct dirent *entry;
    while((entry=readdir(d))){
        if(!strcmp(entry->d_name,".")||!strcmp(entry->d_name,".."))continue;
        char path[241];int len=snprintf(path,sizeof path,"%s%s%s",prefix,*prefix?"/":"",entry->d_name);
        struct stat st,after;
        if(len<=0||len>240||!safe(path)||fstatat(dir,entry->d_name,&st,AT_SYMLINK_NOFOLLOW)){rc=-1;break;}
        if(S_ISDIR(st.st_mode)){
            int sub=openat(dir,entry->d_name,O_RDONLY|O_DIRECTORY|O_NOFOLLOW);
            if(sub<0){rc=-1;break;}rc=snapshot(disk,sub,path,off,count,total);close(sub);if(rc)break;
            continue;
        }
        if(!S_ISREG(st.st_mode)||st.st_size<0||(uint64_t)st.st_size>SYNC_MAX-*total||*count>=SYNC_FILES){rc=-1;break;}
        int fd=openat(dir,entry->d_name,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);if(fd<0){rc=-1;break;}
        uint32_t lens[2]={(uint32_t)len,(uint32_t)st.st_size};
        if(fstat(fd,&after)||!unchanged(&st,&after)||io(disk,lens,sizeof lens,off,1)||io(disk,path,len,off,1)){close(fd);rc=-1;break;}
        unsigned char buf[4096];uint32_t left=lens[1];
        while(left){size_t n=left>sizeof buf?sizeof buf:left;if(read_all(fd,buf,n)||io(disk,buf,n,off,1)){rc=-1;break;}left-=(uint32_t)n;}
        if(fstat(fd,&after)||!unchanged(&st,&after))rc=-1;
        close(fd);if(rc)break;
        (*count)++;*total+=lens[1];
    }
    closedir(d);return rc;
}
/* Compare the complete expected byte version, not mtime alone. */
static int matches(int root,const Change *c){
    char name[241];int dir=parent(root,c->path,name,0);
    if(dir<0)return c->oldlen==ABSENT&&errno==ENOENT;
    int fd=openat(dir,name,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);int err=errno;close(dir);
    if(fd<0)return c->oldlen==ABSENT&&err==ENOENT;
    struct stat a,b;int yes=c->oldlen!=ABSENT&&!fstat(fd,&a)&&S_ISREG(a.st_mode)&&a.st_size==c->oldlen;
    unsigned char buf[4096];uint32_t pos=0;
    while(yes&&pos<c->oldlen){size_t n=c->oldlen-pos;if(n>sizeof buf)n=sizeof buf;yes=!read_all(fd,buf,n)&&!memcmp(buf,c->old+pos,n);pos+=(uint32_t)n;}
    if(yes)yes=!fstat(fd,&b)&&unchanged(&a,&b);
    close(fd);return yes;
}
static int apply(int root,int backup,const Change *c){
    if(!matches(root,c))return -1;
    char name[241];int dir=parent(root,c->path,name,c->newlen!=ABSENT);if(dir<0)return -1;
    int rc=-1;
    if(c->oldlen!=ABSENT){
        char oldname[241];int olddir=parent(backup,c->path,oldname,1);
        if(olddir<0)goto done;
        int saved=linkat(dir,name,olddir,oldname,0);
        if(saved&&errno==EXDEV){
            int copy=openat(olddir,oldname,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600);
            if(copy>=0){saved=write_all(copy,c->old,c->oldlen);if(fsync(copy))saved=-1;if(close(copy))saved=-1;}
        }
        close(olddir);
        if(saved||!matches(root,c))goto done;
    }
    if(c->newlen==ABSENT){rc=unlinkat(dir,name,0);goto done;}
    static unsigned serial;
    char tmp[64];int fd=-1;
    for(unsigned attempt=0;attempt<32;attempt++){
        snprintf(tmp,sizeof tmp,".cfide-sync-%ld-%u",(long)getpid(),++serial);
        fd=openat(dir,tmp,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600);
        if(fd>=0||errno!=EEXIST)break;
    }
    if(fd<0)goto done;
    int bad=write_all(fd,c->data,c->newlen);
    struct stat mode;
    if(c->oldlen!=ABSENT){
        if(fstatat(dir,name,&mode,AT_SYMLINK_NOFOLLOW)||!S_ISREG(mode.st_mode)||fchmod(fd,mode.st_mode&0777))bad=1;
    }
    if(fsync(fd))bad=1;
    if(close(fd))bad=1;
    if(!bad&&matches(root,c)){
        /* Creating a file is no-replace; replacements are atomic. The old
         * inode is retained under /tmp/cfide-sync-backups for recovery. */
        rc=c->oldlen==ABSENT?linkat(dir,tmp,dir,name,0):renameat(dir,tmp,dir,name);
    }
    unlinkat(dir,tmp,0);
done: close(dir);return rc;
}
static int push(int disk,int root,uint32_t count){
    if(count>SYNC_FILES)return -1;
    if(!count)return 0;
    Change *changes=calloc(count,sizeof(*changes));if(!changes)return -1;
    int rc=-1;uint32_t off=SYNC_HEADER,oldtotal=0,newtotal=0;
    for(uint32_t i=0;i<count;i++){
        Change *c=&changes[i];uint32_t lens[3];
        if(io(disk,lens,sizeof lens,&off,0)||!lens[0]||lens[0]>240||io(disk,c->path,lens[0],&off,0)||strlen(c->path)!=lens[0]||!safe(c->path))goto done;
        for(uint32_t j=0;j<i;j++)if(!strcmp(changes[j].path,c->path))goto done;
        c->oldlen=lens[1];c->newlen=lens[2];
        if(c->oldlen==ABSENT&&c->newlen==ABSENT)goto done;
        if(c->oldlen!=ABSENT){if(c->oldlen>SYNC_MAX-oldtotal)goto done;oldtotal+=c->oldlen;c->old=malloc(c->oldlen?c->oldlen:1);if(!c->old||io(disk,c->old,c->oldlen,&off,0))goto done;}
        if(c->newlen!=ABSENT){if(c->newlen>SYNC_MAX-newtotal)goto done;newtotal+=c->newlen;c->data=malloc(c->newlen?c->newlen:1);if(!c->data||io(disk,c->data,c->newlen,&off,0))goto done;}
    }
    for(uint32_t i=0;i<count;i++)if(!matches(root,&changes[i]))goto done;
    if(mkdir("/tmp/cfide-sync-backups",0700)&&errno!=EEXIST)goto done;
    char dir[]="/tmp/cfide-sync-backups/sync-XXXXXX";if(!mkdtemp(dir))goto done;
    int backup=open(dir,O_RDONLY|O_DIRECTORY|O_NOFOLLOW);if(backup<0)goto done;
    rc=0;for(uint32_t i=0;i<count;i++)if(apply(root,backup,&changes[i])){rc=-1;break;}
    close(backup);
done: for(uint32_t i=0;i<count;i++){free(changes[i].old);free(changes[i].data);}free(changes);return rc;
}
/* The shell helper starts one daemon after the initial import. The block
 * cache must be flushed because the host updates the exchange disk directly. */
void cfide_sync_loop(int disk,int root,int block_device){
    uint32_t header[SYNC_HEADER/4]={0};memcpy(header,"CFSR",4);
    if(pwrite(disk,header,sizeof header,0)!=sizeof header)return;
    fsync(disk);
    for(;;){
        usleep(200000);
        if(block_device&&ioctl(disk,BLKFLSBUF,0))return;
        if(pread(disk,header,sizeof header,0)!=sizeof header)return;
        int pull=!memcmp(header,"CFP1",4),write=!memcmp(header,"CFP2",4);
        if(!pull&&!write)continue;
        uint32_t nonce=header[1],count=0,bytes=0,off=SYNC_HEADER;
        int rc=write?push(disk,root,header[2]):0;
        if(!rc)rc=snapshot(disk,root,"",&off,&count,&bytes);
        memset(header,0,sizeof header);memcpy(header,"CFPR",4);header[1]=nonce;header[2]=rc?1:0;header[3]=count;header[4]=off-SYNC_HEADER;
        if(pwrite(disk,header,sizeof header,0)!=sizeof header)return;
        fsync(disk);
    }
}
#ifdef CFIDE_SYNC_TEST
int main(int argc,char **argv){if(argc!=3)return 1;int disk=open(argv[1],O_RDWR),root=open(argv[2],O_RDONLY|O_DIRECTORY);if(disk<0||root<0)return 1;cfide_sync_loop(disk,root,0);return 0;}
#endif
