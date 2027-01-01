"""Check light travel times, scattering phase functions and daily source fluence."""
from pathlib import Path
import json
import sys

import numpy as np
from astropy import units as u

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "reconstruction/density"))
from pulse import pulse as solver_pulse


def audit():
    D=(5.9*u.kpc).to_value(u.lyr)
    rng=np.random.default_rng(83811)
    theta=np.deg2rad(rng.uniform(0.05,90.,100000)/3600)
    ell=(D-rng.uniform(-8.4,12.59,len(theta)))/np.cos(theta)
    z=D-ell*np.cos(theta)
    rho=ell*np.sin(theta)
    r=np.hypot(z,rho)
    mu=(z*np.cos(theta)-rho*np.sin(theta))/r
    s=np.where(z>0.,rho**2/(r+z),r-z)+2*ell*np.sin(theta/2)**2
    def invert(delta):
        return delta*(D+.5*delta)/(delta+2*D*np.sin(theta/2)**2)
    roundtrip=abs(invert(s)-ell).max()
    # Check d(ell)/ds = 1/(1 - mu) using a complex step to avoid cancellation.
    slopes=invert(s+1.e-14j).imag/1.e-14
    derivative_error=abs(slopes*(1-mu)-1).max()
    assert roundtrip<1.e-9 and derivative_error<1.e-7
    g=np.array([.56,.60,.64])
    config=json.loads(Path("web/config.json").read_text())
    np.testing.assert_array_equal(g,config["g"])
    node,weight=np.polynomial.legendre.leggauss(128)
    flux=(1-g*g)/(1+g*g-2*g*node[:,None])**1.5
    phase_norm=weight@flux/2
    phase_mean=(weight*node)@flux/2
    assert max(abs(phase_norm-1))<1e-12 and max(abs(phase_mean-g))<1e-12
    # Split each day at the photometric samples before integrating the flux.
    log=np.genfromtxt('reconstruction/density/sparks_bvi.csv',delimiter=',',names=True,encoding='ascii',dtype=None)
    mag=np.loadtxt('reconstruction/density/source_stmag.csv',delimiter=',',skiprows=1)
    published=np.loadtxt('data/Light-curves.csv',delimiter=',',skiprows=1,usecols=(0,1,2,3))
    curves=solver_pulse()
    np.testing.assert_array_equal(curves["mjd"],published[:,0])
    for i,band in enumerate(("f435w","f606w","f814w"),1):
        np.testing.assert_allclose(curves[band],published[:,i],rtol=5e-12,atol=0)
    grid=np.union1d(np.arange(52284.,52405.),np.r_[log['mjd'],mag[:,1]])
    grid=grid[(grid>=52284.)&(grid<=52404.)]
    t,w=np.polynomial.legendre.leggauss(12)
    mids=grid[:-1]+np.diff(grid)*.5
    T=mids[:,None]+np.diff(grid)[:,None]*.5*t
    def interp(f):
        a=log[log['band']==f]
        return np.interp(T,a['mjd'],a['mag'])
    B,V,I=map(interp,'BVI')
    assert np.min(B-V)>.4 and np.min(V-I)>.4
    # Invert the B and V color terms from Sirianni et al. (2005), Table 18.
    # Normalizing each band separately cancels its constant zero point.
    def fluence(m):
        return np.bincount((mids-52284.).astype(int),weights=(10**(-m/2.5)@w)*np.diff(grid)*.5)
    stellar=np.stack([fluence(np.interp(T,mag[:,1],mag[:,i])) for i in [4,3,2]],axis=1)
    pulse=np.stack([fluence(B-(.108-.068*(B-V))*(B-V)),fluence(V-(.340-.038*(V-I))*(V-I)),stellar[:,0]],axis=1)
    pulse/=pulse.sum(0)
    err=abs(pulse-published[:,1:]).sum(0)
    integral=stellar.sum(0)
    colors=integral/integral[0]
    gains=colors*np.array([.137,.249,.306])*np.array([.65376,.67676,.66436])
    gains/=gains[0]
    assert np.max(err)<1e-4
    np.testing.assert_allclose(gains,config["bandGain"],rtol=0,atol=1.e-5)
    print(f"Maximum distance error {roundtrip:.2e} ly, derivative error {derivative_error:.2e}.")
    print(f"Maximum summed pulse error {err.max():.2e}. Phase and channel gains passed.")


if __name__ == "__main__":
    audit()
