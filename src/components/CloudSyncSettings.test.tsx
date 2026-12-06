// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CloudSyncSettings } from './CloudSyncSettings';
const api=vi.hoisted(()=>({invoke:vi.fn(),status:vi.fn(),sync:vi.fn()}));
vi.mock('../lib/bridge',()=>({isTauri:()=>true}));
vi.mock('@tauri-apps/api/core',()=>({invoke:api.invoke}));
vi.mock('../lib/usageSyncBridge',()=>({getUsageSyncStatus:api.status,syncUsageNow:api.sync}));
beforeEach(()=>{api.invoke.mockReset().mockResolvedValue({config:null,members:[]});api.status.mockReset().mockResolvedValue({settings:{deviceId:'Windows-Test'},phase:'idle'});api.sync.mockReset().mockResolvedValue({phase:'idle',lastError:null});});
afterEach(cleanup);
it('only the owner can revoke another device, with explicit confirmation',async()=>{
 const config={endpoint:'https://example.workers.dev',shareTaskDetails:false,deviceId:'owner-mac',spaceId:'space-1',spaceName:'Team',role:'owner',enabled:true,intervalSeconds:300};
 api.invoke.mockResolvedValue({config,members:[{deviceId:'owner-mac',displayName:'Owner',role:'owner',updatedAt:null},{deviceId:'peer-pc',displayName:'Example',role:'member',updatedAt:null}]});
 render(<CloudSyncSettings usage={null} zh onSynced={vi.fn()}/>);
 await screen.findByText('Team · 已连接');
 const advanced = screen.getByText('高级设置与设备详情').closest('details')!;
 expect(advanced).not.toHaveAttribute('open');
 expect(screen.getByText(/Cloudflare · https/)).not.toBeVisible();
 expect(screen.getByText('自动同步')).toBeVisible();
 expect(screen.getByText('共享任务与项目名')).toBeVisible();
 advanced.open = true;
 screen.getByText('设备访问权限').closest('details')!.open = true;
 fireEvent.click(await screen.findByRole('button',{name:'停用设备'}));
 expect(api.invoke.mock.calls.some(([command])=>command==='revoke_cloud_device')).toBe(false);
 fireEvent.click(screen.getByRole('button',{name:'取消'}));
 expect(screen.queryByRole('button',{name:'确认停用'})).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'停用设备'}));
 fireEvent.click(screen.getByRole('button',{name:'确认停用'}));
 await waitFor(()=>expect(api.invoke).toHaveBeenCalledWith('revoke_cloud_device',{deviceId:'peer-pc'}));
});
it('Windows enrollment retains the existing ID without auto-joining or displaying the Mac keychain action',async()=>{
 render(<CloudSyncSettings usage={null} zh onSynced={vi.fn()}/>);
 await waitFor(()=>expect(screen.getByLabelText('本机设备标识')).toHaveValue('Windows-Test'));
 expect(screen.queryByText('接入已有云空间')).not.toBeInTheDocument();
 expect(api.invoke.mock.calls.every(([command])=>command==='get_cloud_sync_status')).toBe(true);
 expect(api.sync).not.toHaveBeenCalled();
 expect(screen.getByText(/连接后默认自动同步用量和任务明细/)).toBeInTheDocument();
});
it('members have no owner device-revocation controls',async()=>{
 api.invoke.mockResolvedValue({config:{endpoint:'https://example.workers.dev',deviceId:'peer-pc',spaceName:'Team',role:'member',enabled:true,shareTaskDetails:false},members:[{deviceId:'other-pc',displayName:'Example',role:'member',updatedAt:null}]});
 render(<CloudSyncSettings usage={null} zh onSynced={vi.fn()}/>);
 await screen.findByText('Cloudflare · https://example.workers.dev');
 expect(screen.queryByRole('button',{name:'停用设备'})).not.toBeInTheDocument();
 expect(screen.queryByText('设备访问权限')).not.toBeInTheDocument();
});
it('reports device mismatch safely and does not call sync after rejected enrollment',async()=>{
 api.invoke.mockImplementation(async(command:string)=>{if(command==='connect_cloud_sync')throw 'cloud_identity_mismatch private-detail';return {config:null,members:[],canConnectExisting:false};});
 render(<CloudSyncSettings usage={null} zh onSynced={vi.fn()}/>);
 await waitFor(()=>expect(screen.getByLabelText('本机设备标识')).toHaveValue('Windows-Test'));
 fireEvent.change(screen.getByLabelText('邀请码'),{target:{value:'synthetic-invite'}});
 fireEvent.change(screen.getByLabelText('显示名称'),{target:{value:'Test'}});
 fireEvent.submit(screen.getByLabelText('邀请码').closest('form')!);
 expect(await screen.findByRole('alert')).toHaveTextContent('请沿用本机设备标识');
 expect(screen.queryByText(/private-detail/)).not.toBeInTheDocument();
 expect(api.sync).not.toHaveBeenCalled();
});
it('requires an explicit connection and defaults new spaces to task sharing and a first sync',async()=>{
 render(<CloudSyncSettings usage={null} zh onSynced={vi.fn()}/>);
 await waitFor(()=>expect(screen.getByLabelText('本机设备标识')).toHaveValue('Windows-Test'));
 expect(screen.getByLabelText('服务地址')).toHaveValue('');
 expect(screen.getByLabelText('共享任务名称和项目名称（可选）')).toBeChecked();
 expect(api.sync).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText('服务地址'),{target:{value:'https://example.workers.dev'}});
 fireEvent.change(screen.getByLabelText('显示名称'),{target:{value:'Example'}});
 fireEvent.click(screen.getByRole('button',{name:'创建共享空间'}));
 fireEvent.change(screen.getByLabelText('空间名称'),{target:{value:'My team'}});
 fireEvent.change(screen.getByLabelText('建站密钥'),{target:{value:'synthetic-setup-secret'}});
 expect(screen.getByLabelText('建站密钥')).toHaveAttribute('type','password');
 fireEvent.submit(screen.getByLabelText('建站密钥').closest('form')!);
 await waitFor(()=>expect(api.invoke).toHaveBeenCalledWith('connect_cloud_sync',{setup:{endpoint:'https://example.workers.dev',displayName:'Example',deviceId:'Windows-Test',spaceName:'My team',bootstrapSecret:'synthetic-setup-secret',inviteCode:null,shareTaskDetails:true}}));
 await waitFor(()=>expect(api.sync).toHaveBeenCalledTimes(1));
 expect(screen.getByLabelText('建站密钥')).toHaveValue('');
});
it.each([true,false])('joining respects the task sharing choice (%s) and syncs after connecting',async(shareTaskDetails)=>{
 render(<CloudSyncSettings usage={null} zh onSynced={vi.fn()}/>);
 await waitFor(()=>expect(screen.getByLabelText('本机设备标识')).toHaveValue('Windows-Test'));
 fireEvent.change(screen.getByLabelText('服务地址'),{target:{value:'https://example.workers.dev'}});
 fireEvent.change(screen.getByLabelText('邀请码'),{target:{value:'synthetic-invite'}});
 fireEvent.change(screen.getByLabelText('显示名称'),{target:{value:'Example'}});
 if(!shareTaskDetails)fireEvent.click(screen.getByLabelText('共享任务名称和项目名称（可选）'));
 expect(api.sync).not.toHaveBeenCalled();
 fireEvent.submit(screen.getByLabelText('邀请码').closest('form')!);
 await waitFor(()=>expect(api.invoke).toHaveBeenCalledWith('connect_cloud_sync',{setup:{endpoint:'https://example.workers.dev',displayName:'Example',deviceId:'Windows-Test',spaceName:null,bootstrapSecret:null,inviteCode:'synthetic-invite',shareTaskDetails}}));
 await waitFor(()=>expect(api.sync).toHaveBeenCalledTimes(1));
});
it('retains an existing connection with automatic sync and task sharing explicitly off',async()=>{
 api.invoke.mockResolvedValue({config:{endpoint:'https://example.workers.dev',deviceId:'Windows-Test',spaceName:'Team',role:'member',enabled:false,shareTaskDetails:false,intervalSeconds:600},members:[]});
 render(<CloudSyncSettings usage={null} zh onSynced={vi.fn()}/>);
 await screen.findByText('Team · 已连接');
 expect(screen.getByLabelText('自动同步')).not.toBeChecked();
 expect(screen.getByLabelText('共享任务与项目名')).not.toBeChecked();
 expect(api.invoke.mock.calls.every(([command])=>command==='get_cloud_sync_status')).toBe(true);
 expect(api.sync).not.toHaveBeenCalled();
});

it.each([
 {lastError:'cloud_keychain_unavailable',claudeQuotaError:null,heading:'Team · 同步失败，可重试',hint:'系统凭据暂不可用'},
 {lastError:null,claudeQuotaError:'cloud_request_failed',heading:'Team · 已连接',hint:'Claude 额度上传失败'},
])('shows $hint separately from general connection status',async({lastError,claudeQuotaError,heading,hint})=>{
 api.invoke.mockResolvedValue({config:{endpoint:'https://example.workers.dev',deviceId:'mac',spaceName:'Team',role:'member',enabled:true,shareTaskDetails:false,intervalSeconds:300},members:[]});
 api.status.mockResolvedValue({phase:lastError?'error':'idle',lastError,claudeQuotaError});
 render(<CloudSyncSettings usage={null} zh onSynced={vi.fn()}/>);
 await screen.findByText(heading);
 expect(screen.getByRole('status')).toHaveTextContent(hint);
 expect(api.sync).not.toHaveBeenCalled();
});
