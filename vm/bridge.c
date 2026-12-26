/* Thin in-memory console/block-device adapter for TinyEMU (MIT). */
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <emscripten.h>
#include "cutils.h"
#include "iomem.h"
#include "virtio.h"
#include "machine.h"

#define SECTOR 512
static VirtMachine *vm;
static CharacterDevice console;
static uint8_t input[65536];
static unsigned head, tail;
typedef struct {BlockDevice dev; uint8_t *data; uint32_t size;} Disk;
static Disk disks[2];
EM_JS(void, console_output, (const uint8_t *data, int size), {
    Module.onConsole(HEAPU8.slice(data, data + size));
});
static void output(void *opaque, const uint8_t *buf, int len) { (void)opaque; console_output(buf,len); }
static int read_input(void *opaque, uint8_t *buf, int len) {
    (void)opaque; int n=0;
    while(n<len && tail!=head) {buf[n++]=input[tail++ & (sizeof(input)-1)];}
    return n;
}
static int64_t sectors(BlockDevice *d) {return ((Disk*)d->opaque)->size/SECTOR;}
static int disk_read(BlockDevice *d,uint64_t sector,uint8_t *buf,int n,BlockDeviceCompletionFunc *cb,void *opaque) {
    (void)cb;(void)opaque; Disk *disk=d->opaque;
    if(n<0||sector>(uint64_t)sectors(d)||(uint64_t)n>(uint64_t)sectors(d)-sector)return -1;
    memcpy(buf,disk->data+sector*SECTOR,(size_t)n*SECTOR);return 0;
}
static int disk_write(BlockDevice *d,uint64_t sector,const uint8_t *buf,int n,BlockDeviceCompletionFunc *cb,void *opaque) {
    (void)cb;(void)opaque;Disk *disk=d->opaque;
    if(n<0||sector>(uint64_t)sectors(d)||(uint64_t)n>(uint64_t)sectors(d)-sector)return -1;
    memcpy(disk->data+sector*SECTOR,buf,(size_t)n*SECTOR);return 0;
}
static void init_disk(Disk *d,uint8_t *data,uint32_t size) {
    d->data=data;d->size=size;d->dev=(BlockDevice){sectors,disk_read,disk_write,d};
}
EMSCRIPTEN_KEEPALIVE int cfvm_start(uint8_t *bios,int bios_len,uint8_t *kernel,int kernel_len,uint8_t *root,int root_len,uint8_t *exchange,int exchange_len,int ram_mb) {
    if(vm||!bios||!kernel||!root||!exchange||root_len<=0||exchange_len<=0||root_len%SECTOR||exchange_len%SECTOR)return -1;
    VirtMachineParams p;virt_machine_set_defaults(&p);p.vmc=&riscv_machine_class;p.machine_name="riscv64";p.ram_size=(ram_mb==128||ram_mb==256||ram_mb==512||ram_mb==1024?(unsigned)ram_mb:384u)<<20;p.rtc_real_time=1;
    p.cmdline="console=hvc0 root=/dev/vda rw loglevel=3";
    p.files[VM_FILE_BIOS]=(VMFileEntry){NULL,bios,bios_len};p.files[VM_FILE_KERNEL]=(VMFileEntry){NULL,kernel,kernel_len};
    console.write_data=output;console.read_data=read_input;p.console=&console;
    init_disk(&disks[0],root,root_len);init_disk(&disks[1],exchange,exchange_len);
    p.drive_count=2;p.tab_drive[0].block_dev=&disks[0].dev;p.tab_drive[1].block_dev=&disks[1].dev;
    vm=virt_machine_init(&p);return vm?0:-1;
}
EMSCRIPTEN_KEEPALIVE int cfvm_input(const uint8_t *data,int size) {
    if(size<0 || (unsigned)size>sizeof(input)-(head-tail))return -1;
    for(int i=0;i<size;i++)input[head++&(sizeof(input)-1)]=data[i];return 0;
}
EMSCRIPTEN_KEEPALIVE void cfvm_resize(int cols, int rows) {
    if(vm && vm->console_dev) virtio_console_resize_event(vm->console_dev,cols,rows);
}
EMSCRIPTEN_KEEPALIVE void cfvm_step(void) {
    if(!vm)return;
    if(vm->console_dev&&virtio_console_can_write_data(vm->console_dev)) {
        uint8_t buf[128];int n=virtio_console_get_write_len(vm->console_dev);if(n>(int)sizeof(buf))n=sizeof(buf);
        n=read_input(NULL,buf,n);if(n>0)virtio_console_write_data(vm->console_dev,buf,n);
    }
    for(int i=0;i<5;i++){if(virt_machine_get_sleep_duration(vm,1))break;virt_machine_interp(vm,200000);}
}
